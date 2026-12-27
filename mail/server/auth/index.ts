/**
 * Who is here, and does Deft still let them in.
 * People sign in with Deft (OAuth with PKCE). Deft says who they are; this server keeps two kinds of things: Deft's grants, sealed, and its own sessions, as hashes.
 * `check` is the one function that stands between a person and any work done for them.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { api, type Api, type Me } from '../../shared/api.ts';
import type { z } from 'zod';
import { CannotStart, onThisMachine } from '../config.ts';
import { notAllowed, Refusal, signIn, type Deps, type Routes } from '../http.ts';
import { newId, secret, sha256 } from '../store/cipher.ts';
import type { AgentRight, Person, Thing, Who } from './access.ts';
import { createDeft, DeftAway, DeftSaysNo, notAMember, notFoundThere, ALWAYS, SCOPES, TOOLS, WrongAddress, type GrantKind, type Tokens, type Tool } from './deft.ts';
import { createFaces } from './faces.ts';
import { KEPT, tidying } from './tidy.ts';

export { migrations } from './faces.ts';

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
/** The longest time the server believes an answer of Deft. */
export const BELIEVED = 5 * MINUTE;
const ASK_EARLY = 4 * MINUTE;
/** How long stored mail can be read while Deft cannot be reached. */
export const WITHOUT_DEFT = DAY;
const SESSION = 30 * DAY;
/** After Deft did not answer, others do not wait for it again at once. */
const QUIET = 20_000;

/** What somebody wants to do: read what is stored, make the server work for them, or let a mail go out now. */
export type Need = 'read' | 'work' | 'send';
type Standing = 'known' | 'in' | 'signed-out' | 'refused';
type PersonRow = Person & { deftPerson: string; workspaceName: string; picture: string | null; standing: Standing; checkedAt: number | null; profileAt: number | null; settings: string };
/** What a signed address opens. `part` is chosen by the part of the server that makes it, for example `file:2`. */
export type SignedThing = ({ message: string } | { draft: string }) & { part: string } | { /** The picture of a person, by its name in faces.ts. */ face: string };

export type Auth = {
  /** Used by http.ts: who sends this request, and is it still allowed. `ours`: `/mcp` asks this for an agent. Without it the key of an agent is no key at all: what it does past `/mcp` would be counted, marked and written down by nobody. */
  who(request: Request, route: keyof Api, params: Record<string, string>, ours?: boolean): Promise<Who | null>;
  /**
   * May the server do this for this person now? Asks Deft when the last yes is older than five minutes, and always before a send. Throws a refusal with words for a person.
   * Work in the background calls it with 'work' before each round, and again when a round takes longer than five minutes.
   */
  check(person: string, need: Need): Promise<void>;
  /** The person behind an agent's key, for the MCP endpoint. */
  agent(key: string, need: Need): Promise<Who & { is: 'agent' }>;
  /** Is this session or key still good? Without asking Deft. */
  alive(who: Who): boolean;
  /**
   * Looks at the session or key once more, without asking Deft, and gives the person as they are now. Throws when it has ended meanwhile.
   * Call it after everything that takes time and before something is done or sent: http.ts does so when a body has come in.
   */
  still(who: Who): Who;
  /** 'in': let in when Deft was last asked. 'signed-out': must sign in at Deft again. 'refused': Deft does not let them in. */
  standing(person: string): 'known' | 'in' | 'signed-out' | 'refused';
  person(id: string): (Person & { deftPerson: string; picture: string | null }) | null;
  /** A colleague by the id Deft gave them. Null when they are not in Deft's list of members. */
  colleague(of: Person, deftPerson: string): (Person & { deftPerson: string; picture: string | null }) | null;
  /**
   * Everybody in the workspace, as Deft lists them. Deft gives at most 200 at once: `call(person, 'member_list', { query })` finds the others, and then they are here too.
   * For a guest it is only themselves.
   */
  colleagues(of: Person): (Person & { deftPerson: string; picture: string | null })[];
  /** Calls one tool of Deft for a person. Throws DeftSaysNo or DeftAway. `needs-files`, `needs-events` and `needs-defty` mean that the person must be asked for one more permission. */
  call(person: string, tool: Tool, args: Record<string, unknown>, /** Runs when everything else is done and the question leaves next, again before a second try. It may throw. */ last?: () => void, /** Nobody waits for the answer any more. */ signal?: AbortSignal): Promise<unknown>;
  has(person: string, kind: GrantKind): boolean;
  upload(prepared: { upload_url: string; headers: Record<string, string> }, bytes: Uint8Array<ArrayBuffer>, last?: () => void): Promise<void>;
  /** The first half of a sign-in anywhere: keeps `data` for ten minutes and gives the `state` to send along. */
  begin(it: { purpose: string; browser: string; person: string | null; data: unknown }): string;
  /** The second half: works once, for the same purpose and the same browser. */
  end<T>(it: { purpose: string; browser: string; state: string }): { person: string | null; data: T };
  /** An address a browser can open by itself, for one thing and one session, for some minutes. Check `may` before you make one. */
  sign(who: Who, thing: SignedThing, minutes?: number): { address: string; until: number };
  /** The address of a picture of a person, for the one it is shown to. It stays the same for a day, so that the browser asks once. */
  face(who: Who, picture: string | null): string | null;
  /** What a signed address opens. http.ts has checked it already when the route is called. */
  signed(what: string): SignedThing;
  newKey(): { key: string; hash: string };
  /** What the person chose, with our own choice for the rest. */
  settings(person: string): Settings;
};
export type Settings = z.infer<typeof Me>['settings'];

const refused = () => new Refusal(401, 'refused', 'Deft no longer lets you in.', 'Ask the owner of your workspace.');
const again = () => new Refusal(401, 'sign-in-again', 'Your sign-in at Deft has ended. Reading, new mail and scheduled mail wait until you sign in again.', 'Sign in with Deft again. Nothing is lost.');
const over = () => new Refusal(400, 'sign-in-over', 'Deft did not accept this sign-in.', 'Begin again from the start.');
const elsewhere = () => new Refusal(403, 'another-workspace', 'This Email belongs to another workspace of Deft.', 'Open the Email of your own workspace, or sign in to Deft with your account there.');
const closed = () => new Refusal(403, 'door-closed', 'This address has run out, or it was used already.', 'Whoever runs this server starts it again. Then a new address stands in its log.');
/** Deft lets members ask Defty, and no permission changes that for a guest. */
export const noGuests = () => new Refusal(403, 'defty-guest', 'Guests can not ask Defty.', 'Ask a member of the workspace to do it.');
const hash = (value: string) => sha256(value).toString('hex');
/** Changing requests that only read. They go on while Deft cannot be reached. */
const READS = new Set<keyof Api>(['threadsById', 'addresses']);

export function createAuth({ config, store, access, inside, log }: Pick<Deps, 'config' | 'store' | 'access' | 'inside' | 'log'>): Auth & Inner {
  const { db, vault, now } = store;
  /** How this server is known to Deft, once somebody has begun to sign in. */
  const clientNow = () => JSON.parse(store.meta('deft client') ?? 'null') as Client | null;
  const deft = createDeft(config, now, () => clientNow()?.api ?? null);
  const redirect = `${config.url}/signed-in`, faces = createFaces({ config, store }, async () => (await deft.where()).goesBy);

  let registering: Promise<Client> | null = null;
  /** Deft gives an app only what it named when it registered. So Email registers anew when it needs something else, one at a time, and what was given under the name before goes on with that one. */
  const clientFor = async (kind: GrantKind): Promise<Client> => {
    for (let n = 0; n < 3; n++) {
      const { goesBy } = await deft.where(), known = clientNow();
      if (known?.api === goesBy && known.redirect === redirect && SCOPES[kind].every((scope) => (known.scopes ?? ALWAYS).includes(scope))) return known;
      if (!SCOPES[kind].every((scope) => ALWAYS.includes(scope))) {
        const has = await deft.has(SCOPES[kind]);
        if (has === null) throw new Refusal(409, 'no-defty', 'Email can not see whether your Deft has this permission.', 'Tell whoever runs your Deft.');
        if (!has) throw new Refusal(409, 'no-defty', 'Your Deft can not do this for Email yet.', 'Whoever runs it can update it.');
      }
      registering ??= deft.register(redirect).then((made) => { const client = { api: goesBy, redirect, ...made }; store.setMeta('deft client', JSON.stringify(client)); return client; }).finally(() => { registering = null; });
      await registering;
    }
    throw new DeftAway(false);
  };

  // ── The one workspace of this server ──────────────────────────
  // `OPENED` is beside it when somebody opened the address in the log for it. A workspace that only the setting named, or the first sign-in on one's own computer, opens nothing to others by itself.
  const HOME = 'workspace', OPENED = 'opened', kept = store.meta(HOME);
  if (config.workspace && kept && config.workspace !== kept) throw new CannotStart(`This data belongs to the workspace ${kept} of Deft, but DEFT_EMAIL_WORKSPACE says ${config.workspace}. Set it to ${kept}, or give the other workspace a server with a folder of its own (DEFT_EMAIL_DATA).`);
  if (config.workspace && !kept) store.setMeta(HOME, config.workspace);
  /** Only a server that nobody else can open may take the first workspace that comes: its address leads to this machine, and it listens on this machine alone. */
  const mayTake = onThisMachine(config.url) && ['127.0.0.1', '::1', 'localhost'].includes(config.host);
  const home = () => config.workspace ?? (mayTake || store.meta(OPENED) !== null ? store.meta(HOME) : null);
  const noHome = () => home() === null && !mayTake;
  /** The code in the address that stands in the log. Only what it is known by is here, and only in memory: each start makes another one. */
  let door: { mark: string; until: number } | null = null;
  /** A clock that was set back does not make the hour longer. */
  const counts = (one: typeof door) => one !== null && one.until > now() && one.until <= now() + HOUR;
  /** What a code is known by, while it counts. Wrong, used, run out or from an earlier start: nobody is told which. */
  const markOf = (code: string) => { const mark = hash(code); if (!door || !counts(door) || !timingSafeEqual(Buffer.from(mark), Buffer.from(door.mark))) throw closed(); return mark; };
  const stillOpen = (mark: string) => counts(door) && door!.mark === mark;
  /** The address that opens the server for the workspace of whoever signs in there. What stands behind # is sent to nobody: the page takes it out of the address and gives it to this server alone. */
  const makeDoor = (): string | null => {
    if (!noHome()) return null;
    const code = secret();
    door = { mark: hash(code), until: now() + HOUR };
    return `This Email does not belong to a workspace yet. An owner or admin of yours opens this address within an hour and signs in: ${config.url}/#/door/${code}`;
  };
  /** Lets this workspace in, or says why not. Asked before anything about the person is kept, and once more in the step that keeps it. `mark`: they came by the address in the log. */
  const atHome = (workspace: string, mark: string | null) => {
    const ours = home() ?? store.meta(HOME);
    if (ours && ours !== workspace) throw elsewhere();
    if (!noHome() || (mark && stillOpen(mark))) return;
    throw mark ? closed() : new Refusal(403, 'workspace-not-set', 'This Email does not know yet which workspace it belongs to.', `Whoever runs this server opens the address that stands in its log, or sets DEFT_EMAIL_WORKSPACE to ${workspace}.`);
  };

  // ── People ────────────────────────────────────────────────────
  const COLUMNS = `id, deft, workspace, person AS deftPerson, name, email, picture, role, workspace_name AS workspaceName, standing, checked_at AS checkedAt, profile_at AS profileAt, settings`;
  const byId = db.prepare<[string], PersonRow>(`SELECT ${COLUMNS} FROM people WHERE id = ?`);
  const byDeft = db.prepare<[string, string, string], PersonRow>(`SELECT ${COLUMNS} FROM people WHERE deft = ? AND workspace = ? AND person = ?`);
  const listed = db.prepare<[string, string], PersonRow>(`SELECT ${COLUMNS} FROM people WHERE deft = ? AND workspace = ? AND listed_at IS NOT NULL ORDER BY name COLLATE NOCASE`);
  const here = (row: PersonRow | undefined): PersonRow | null => (row && row.deft === config.deft.url && row.workspace === home() ? row : null);

  type Told = { id: string; name: string | null; email: string | null; role: string; avatar_url?: string | null };
  type Context = { org?: { id: string; name: string }; user?: Told };
  const ROLES = ['owner', 'admin', 'member', 'guest'];
  const remember = db.prepare(`INSERT INTO people (id, deft, workspace, person, name, email, role, workspace_name, listed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (deft, workspace, person) DO UPDATE SET name = excluded.name, email = CASE excluded.email WHEN '' THEN email ELSE excluded.email END, role = excluded.role,
      workspace_name = excluded.workspace_name, listed_at = coalesce(excluded.listed_at, listed_at),
      -- Deft lists somebody again whom it had refused: they were let in again, and must only sign in.
      standing = CASE WHEN standing = 'refused' AND excluded.listed_at IS NOT NULL THEN 'signed-out' ELSE standing END, refused_at = CASE WHEN excluded.listed_at IS NULL THEN refused_at END`);
  const save = (workspace: { id: string; name: string }, told: Told, listedAt: number | null): PersonRow => {
    remember.run(newId('p'), config.deft.url, workspace.id, told.id, told.name || told.email || 'Somebody', told.email ?? '', ROLES.includes(told.role) ? told.role : 'guest', workspace.name, listedAt);
    return byDeft.get(config.deft.url, workspace.id, told.id)!;
  };

  const signedOut = db.prepare<[string, string], PersonRow>(`SELECT ${COLUMNS} FROM people WHERE deft = ? AND workspace = ? AND standing = 'signed-out'`);
  /** Longer ago than this. A time in the future comes from a clock that was set back, and counts as old. */
  const old = (at: number | null | undefined, ms: number) => at === null || at === undefined || at > now() || now() - at > ms;

  /** The name of the workspace, and who else is in it. */
  const learn = async (person: PersonRow, access: string): Promise<PersonRow> => {
    const context = await deft.call(access, 'platform_context', {}) as Context;
    if (context.org?.id !== person.workspace || context.user?.id !== person.deftPerson) throw new DeftSaysNo(200, 'another-person', '');
    const workspace = { id: context.org.id, name: context.org.name };
    const members = await deft.call(access, 'member_list', { include_agents: false, limit: 200 }) as (Told & { is_active?: boolean })[];
    // A guest is not shown everybody, and a long list is cut: only a full list says who has left. They can have become a guest between the two questions, and then the list says so.
    const role = members.find((member) => member.id === person.deftPerson)?.role ?? context.user.role, full = role !== 'guest' && members.length < 200;
    db.transaction(() => {
      const at = now();
      for (const member of members) save(workspace, member, at);
      if (full) db.prepare('UPDATE people SET listed_at = NULL WHERE deft = ? AND workspace = ? AND listed_at <> ?').run(config.deft.url, person.workspace, at);
      save(workspace, { ...context.user!, role }, at);
      db.prepare('UPDATE people SET profile_at = ? WHERE id = ?').run(at, person.id);
    })();
    inside.emit('listed');
    /** Of whom nobody could say anything is asked with the next list. */
    const left = async () => { for (const one of full ? signedOut.all(person.deft, person.workspace) : []) if (!members.some((member) => member.id === one.deftPerson) && await lookUp(byId.get(person.id)!, one).catch(() => null) === 'out' && byId.get(one.id)?.standing === 'signed-out') refuse(one.id); };
    // A guest is not shown everybody. Whoever signs in has the pictures with their first page, unless Deft takes its time. Then this goes on without them.
    const look = role === 'guest' ? null : faces.look(person.workspace, [...members, context.user], (tool, args) => deft.call(access, tool, args));
    await Promise.race([Promise.all([left(), look]).catch(() => {}), new Promise((done) => { setTimeout(done, 1000).unref(); })]);
    return byId.get(person.id)!;
  };

  // ── Grants ────────────────────────────────────────────────────
  type GrantRow = { id: string; sealed: Buffer; state: 'good' | 'refreshing' };
  const grantGet = db.prepare<[string, string], GrantRow>('SELECT id, sealed, state FROM grants WHERE person = ? AND kind = ?');
  const openGrant = (person: string, kind: GrantKind, row: GrantRow) => vault.open<Tokens & { client: string }>(row.sealed, `grant ${person} ${kind}`);
  const putGrant = (person: string, kind: GrantKind, held: Tokens & { client: string }) => {
    db.prepare("INSERT INTO grants (person, kind, id, sealed, state) VALUES (?, ?, ?, ?, 'good') ON CONFLICT DO UPDATE SET id = excluded.id, sealed = excluded.sealed, state = 'good'").run(person, kind, newId('g'), vault.seal(held, `grant ${person} ${kind}`));
  };
  const needs = (kind: GrantKind) => new Refusal(403, `needs-${kind}`, `Deft must first allow Email to ${kind === 'files' ? 'save files' : kind === 'events' ? 'make events' : 'ask Defty'}.`, 'Give the permission in Deft, then try again.');
  /** Why there is no grant to work with, as it is true for this person now. */
  const without = (person: string, kind: GrantKind) => {
    const { standing } = byId.get(person)!;
    return standing === 'refused' ? refused() : kind === 'basic' || standing !== 'in' ? again() : needs(kind);
  };
  /** This grant is gone. Without the basic one the person must sign in again; that never means that Deft refused them. */
  const lose = (person: string, kind: GrantKind, id: string) => {
    const out = db.transaction(() => db.prepare('DELETE FROM grants WHERE person = ? AND kind = ? AND id = ?').run(person, kind, id).changes === 1
      && kind === 'basic' && db.prepare("UPDATE people SET standing = 'signed-out' WHERE id = ? AND standing = 'in'").run(person).changes === 1)();
    if (out) inside.emit('stopped', person, 'signed-out');
  };
  /** Deft does not let them in any more. */
  const refuse = (person: string) => {
    db.transaction(() => {
      db.prepare("UPDATE people SET standing = 'refused', refused_at = ?, checked_at = NULL WHERE id = ?").run(now(), person);
      db.prepare('DELETE FROM grants WHERE person = ?').run(person);
      db.prepare('UPDATE sessions SET refused = 1 WHERE person = ?').run(person);
      db.prepare('UPDATE agents SET ended_at = ? WHERE person = ? AND ended_at IS NULL').run(now(), person);
    })();
    log('Deft refused a person. Their sessions, keys and sync have ended.');
    inside.emit('stopped', person, 'refused');
  };
  // The server stopped while Deft was answering: that refresh token may be used up, so it is not tried again.
  for (const { person, kind, id } of db.prepare("SELECT person, kind, id FROM grants WHERE state = 'refreshing'").all() as { person: string; kind: GrantKind; id: string }[]) lose(person, kind, id);

  // ── Taken out, or only signed out ─────────────────────────────
  const canAsk = db.prepare<[string, string], PersonRow>(`SELECT ${COLUMNS} FROM people WHERE deft = ? AND workspace = ? AND standing = 'in' AND role <> 'guest' AND id IN (SELECT person FROM grants WHERE kind = 'basic') ORDER BY checked_at DESC`);
  /** People whose own grant has just died. Nobody is asked through them, so no two can wait for each other. */
  const dying = new Set<string>();
  /** Asks Deft with the grant of a colleague. Null: this colleague cannot tell. */
  const lookUp = (colleague: PersonRow, person: PersonRow): Promise<'in' | 'out' | null> => withToken(colleague.id, 'basic', async (access) => {
    try { await deft.call(access, 'member_get', { user_id: person.deftPerson }); return 'in'; }
    catch (error) {
      if (!notFoundThere(error)) throw error;
      // Deft shows a guest only some people, and this colleague may have become one a moment ago.
      return (await deft.call(access, 'member_get', { user_id: colleague.deftPerson }) as Told).role === 'guest' ? null : 'out';
    }
  });
  const whereIs = async (person: PersonRow): Promise<'in' | 'out' | 'nobody to ask' | 'no answer'> => {
    for (const colleague of canAsk.all(person.deft, person.workspace)) {
      if (dying.has(colleague.id)) continue;
      try { const is = await lookUp(colleague, person); if (is) return is; }
      catch (error) { if (error instanceof DeftAway) return 'no answer'; }
    }
    return 'nobody to ask';
  };
  /** Deft ends the grant of somebody it takes out, and also when they only disconnect Email. Which of the two it was is found out before anybody is told anything. */
  const ended = async (person: string, id: string) => {
    dying.add(person);
    let is: Awaited<ReturnType<typeof whereIs>>;
    try { is = await whereIs(byId.get(person)!); } finally { dying.delete(person); }
    if (is === 'out' && grantGet.get(person, 'basic')?.id === id) refuse(person); else lose(person, 'basic', id);
  };
  const lookedFor = new Map<string, number>();
  /** Deft has just let this colleague in, so they are the one to ask about everybody who is signed out: they may have been taken out since. */
  const lookForOthers = async (colleague: PersonRow) => {
    if (colleague.role === 'guest') return;
    for (const person of signedOut.all(colleague.deft, colleague.workspace)) {
      if (!old(lookedFor.get(person.id), ASK_EARLY)) continue;
      lookedFor.set(person.id, now());
      if (await lookUp(colleague, person) === 'out' && byId.get(person.id)?.standing === 'signed-out') refuse(person.id);
    }
  };

  /** Who was refused so long ago that what is kept for them must go. Whoever Deft has let in again since is not among them. */
  const due = async (): Promise<string[]> => {
    const all: string[] = [], refusedOn = db.prepare<[number], PersonRow>(`SELECT ${COLUMNS} FROM people WHERE standing = 'refused' AND refused_at <= ?`);
    for (const person of refusedOn.all(now() - KEPT)) {
      const is = await whereIs(person);
      if (is === 'in') db.prepare("UPDATE people SET standing = 'signed-out', refused_at = NULL WHERE id = ? AND standing = 'refused'").run(person.id);
      else if (is !== 'no answer' && byId.get(person.id)?.standing === 'refused') all.push(person.id);
    }
    return all;
  };

  // ── Tokens ────────────────────────────────────────────────────
  const refreshing = new Map<string, Promise<Tokens & { client: string }>>();
  /** A refresh token works once: one refresh at a time, written down before it is used. Any answer but a clear one ends the grant. */
  const refresh = (person: string, kind: GrantKind): Promise<Tokens & { client: string }> => {
    const key = `${person} ${kind}`;
    const running = refreshing.get(key);
    if (running) return running;
    /** The grant that is here now: another one, when they signed in again meanwhile. */
    const newest = () => { const row = grantGet.get(person, kind); if (!row) throw without(person, kind); return openGrant(person, kind, row); };
    const one = (async () => {
      const row = grantGet.get(person, kind);
      if (!row || row.state !== 'good') throw without(person, kind);
      const held = openGrant(person, kind, row), here = () => grantGet.get(person, kind)?.id === row.id;
      // Is Deft there at all? A token that is thrown into the dark would sign the person out for nothing.
      try { await deft.ping(held.access); }
      catch (error) {
        if (error instanceof DeftAway || error instanceof WrongAddress) throw error;
        if (notAMember(error) && here()) { refuse(person); throw refused(); }
      }
      if (db.prepare("UPDATE grants SET state = 'refreshing' WHERE id = ?").run(row.id).changes === 0) return newest();
      let fresh: Tokens & { client: string };
      try { fresh = { ...await deft.refresh(held.client, held.refresh), client: held.client }; }
      catch (error) {
        // Neither of these has used the token.
        if ((error instanceof DeftAway && !error.sent) || error instanceof WrongAddress) { db.prepare("UPDATE grants SET state = 'good' WHERE id = ?").run(row.id); throw error; }
        // A lost answer ends the grant too, but only a clear no can mean that they were taken out.
        if (kind === 'basic' && error instanceof DeftSaysNo && here()) await ended(person, row.id); else lose(person, kind, row.id);
        return newest();
      }
      if (db.prepare("UPDATE grants SET sealed = ?, state = 'good' WHERE id = ?").run(vault.seal(fresh, `grant ${person} ${kind}`), row.id).changes === 1) return fresh;
      // The grant was replaced or taken away meanwhile. Nobody knows these tokens, so Deft gets them back.
      void deft.drop(fresh);
      return newest();
    })().finally(() => refreshing.delete(key));
    refreshing.set(key, one);
    return one;
  };
  const tokenFor = async (person: string, kind: GrantKind): Promise<Tokens> => {
    const row = grantGet.get(person, kind);
    if (!row) throw without(person, kind);
    if (row.state === 'refreshing') return refreshing.get(`${person} ${kind}`) ?? refresh(person, kind);
    const held = openGrant(person, kind, row);
    return held.until - now() > 2 * MINUTE ? held : refresh(person, kind);
  };
  /** Does something with a token. When Deft does not know the token any more it did nothing, so it is safe to do it once more with a new one. */
  const withToken = async <T>(person: string, kind: GrantKind, work: (access: string) => Promise<T>): Promise<T> => {
    const held = await tokenFor(person, kind);
    try { return await work(held.access); }
    catch (error) {
      if (!(error instanceof DeftSaysNo) || error.answered !== 401) throw error;
      const row = grantGet.get(person, kind);
      const current = row?.state === 'good' ? openGrant(person, kind, row) : null;
      return work((current && current.access !== held.access ? current : await refresh(person, kind)).access);
    }
  };

  // ── Does Deft still let them in ───────────────────────────────
  type Answered = 'yes' | 'away' | 'wrong address';
  const asking = new Map<string, Promise<Answered>>();
  let away = -Infinity, wrong = false;
  /** A silence that lies in the future is one from before the clock was set back. */
  const quiet = () => { const since = now() - away; return since >= 0 && since < QUIET; };
  /** Asks Deft, and brings the role along: it is never older than the yes. */
  const ask = (person: PersonRow): Promise<Answered> => {
    const running = asking.get(person.id);
    if (running) return running;
    const one = (async (): Promise<Answered> => {
      for (;;) {
        const at = now(), grant = grantGet.get(person.id, 'basic')?.id;
        try {
          const told = await withToken(person.id, 'basic', async (access) => {
            // Both at once: a mail that is about to go waits for this.
            const [says, role] = await Promise.all([deft.ping(access), deft.call(access, 'member_get', { user_id: person.deftPerson })]);
            if (says.workspace !== person.workspace || says.person !== person.deftPerson) throw new DeftSaysNo(401, 'another-person', '');
            return role as Told;
          });
          away = -Infinity;
          wrong = false;
          const written = db.transaction(() => {
            if (db.prepare("UPDATE people SET checked_at = ? WHERE id = ? AND standing = 'in'").run(at, person.id).changes === 0) return false;
            save({ id: person.workspace, name: person.workspaceName }, told, null);
            return true;
          })();
          // They were refused or signed out while Deft was answering.
          if (!written) throw without(person.id, 'basic');
          void lookForOthers(byId.get(person.id)!).catch(() => {});
          if (old(person.profileAt, HOUR)) void withToken(person.id, 'basic', (access) => learn(person, access)).catch(() => {});
          return 'yes';
        } catch (error) {
          if (error instanceof DeftAway) { away = now(); return 'away'; }
          if (error instanceof WrongAddress) {
            if (!wrong) log('Deft goes by another address than the one this server has for it. Look at DEFT_URL and DEFT_API_URL. Until then nothing is fetched or sent.');
            wrong = true;
            return 'wrong address';
          }
          if (!(error instanceof DeftSaysNo)) throw error;
          const newest = grantGet.get(person.id, 'basic')?.id;
          // A tool that says that something went wrong says nothing about this person. That Deft does not find them does.
          if (error.answered !== 401 && error.answered !== 403 && !notFoundThere(error)) { away = now(); return 'away'; }
          if (newest !== undefined && newest === grant) { if (notAMember(error)) refuse(person.id); else await ended(person.id, newest); }
          // Signed in again while the old grant was asked: now the new one is.
          if (byId.get(person.id)?.standing === 'in' && grantGet.get(person.id, 'basic')) continue;
          throw without(person.id, 'basic');
        }
      }
    })().finally(() => asking.delete(person.id));
    asking.set(person.id, one);
    return one;
  };

  const check: Auth['check'] = async (id, need) => {
    const standing = () => {
      const person = here(byId.get(id));
      if (!person || person.standing === 'known') throw signIn();
      if (person.standing !== 'in') throw without(id, 'basic');
      return person;
    };
    let person = standing();
    // A yes from the future comes from a clock that was set back. It counts for nothing.
    const age = person.checkedAt === null || person.checkedAt > now() ? Infinity : now() - person.checkedAt;
    if (need !== 'send' && age < BELIEVED) {
      if (age > ASK_EARLY && !quiet()) ask(person).catch(() => {});
      return;
    }
    // An answer that is already on its way may have been given before the person was removed. It is waited for, and then they may be out already.
    if (need === 'send') { await asking.get(id)?.catch(() => {}); person = standing(); }
    const answer = need !== 'send' && quiet() ? 'away' : await ask(person);
    if (answer === 'yes') return;
    if (need === 'read' && age < WITHOUT_DEFT) return;
    throw answer === 'away' ? new DeftAway(false) : new WrongAddress();
  };

  // ── Sessions, keys, signed addresses ──────────────────────────
  const sessionGet = db.prepare<[string], { person: string; seen_at: number; until: number; refused: number }>('SELECT person, seen_at, until, refused FROM sessions WHERE id = ?');
  const agentGet = db.prepare<[string], { id: string; person: string; name: string; may: string; used_at: number | null }>('SELECT id, person, name, may, used_at FROM agents WHERE key = ? AND ended_at IS NULL');
  const agentById = db.prepare<[string], { person: string; name: string; may: string }>('SELECT person, name, may FROM agents WHERE id = ? AND ended_at IS NULL');
  const toPerson = (row: PersonRow): Person => ({ id: row.id, workspace: row.workspace, deft: row.deft, name: row.name, email: row.email, role: row.role });
  const rootOf = (session: string) => db.prepare('SELECT coalesce(root, id) FROM sessions WHERE id = ?').pluck().get(session) as string | undefined;
  const newSession = (person: string, root: string | null) => {
    const value = `es_${secret()}`, at = now(), until = at + SESSION;
    db.prepare('DELETE FROM sessions WHERE until < ?').run(at);
    db.prepare('INSERT INTO sessions (id, person, made_at, seen_at, until, root) VALUES (?, ?, ?, ?, ?, ?)').run(hash(value), person, at, at, until, root);
    return { session: value, until };
  };
  const bySession = (id: string): Who => {
    const row = sessionGet.get(id), at = now();
    if (!row || row.until <= at) throw signIn();
    if (row.refused) throw refused();
    const person = here(byId.get(row.person));
    if (!person) throw signIn();
    if (at - row.seen_at > HOUR) db.prepare('UPDATE sessions SET seen_at = ?, until = ? WHERE id = ?').run(at, at + SESSION, id);
    return { is: 'person', person: toPerson(person), session: id };
  };
  const agentWho = (id: string, row: { person: string; name: string; may: string } | undefined): Who & { is: 'agent' } => {
    const person = row && here(byId.get(row.person));
    if (!row || !person) throw signIn();
    return { is: 'agent', person: toPerson(person), agent: id, name: row.name, may: JSON.parse(row.may) as AgentRight[] };
  };
  const byKey = (key: string): Who & { is: 'agent' } => {
    const row = agentGet.get(hash(key)), at = now();
    if (row && at - (row.used_at ?? 0) > MINUTE) db.prepare('UPDATE agents SET used_at = ? WHERE id = ?').run(at, row.id);
    return agentWho(row?.id ?? '', row);
  };

  const still = <W extends Who>(who: W): W => {
    const now = who.is === 'person' ? bySession(who.session) : agentWho(who.agent, agentById.get(who.agent));
    if (byId.get(now.person.id)!.standing !== 'in') throw without(now.person.id, 'basic');
    return now as W;
  };

  const signing = vault.key('signed addresses 1');
  const mark = (payload: string) => createHmac('sha256', signing).update(payload).digest();
  type Signed = { t: SignedThing; w: ['s' | 'a', string]; u: number };
  const signed = (who: Who, thing: SignedThing, until: number) => {
    const payload = Buffer.from(JSON.stringify({ t: thing, w: who.is === 'person' ? ['s', who.session] : ['a', who.agent], u: until } satisfies Signed)).toString('base64url');
    return { address: `/api/signed/${payload}.${mark(payload).toString('base64url')}`, until };
  };
  const readSigned = (what: string): Signed => {
    const [payload = '', given = ''] = what.split('.');
    const right = mark(payload), got = Buffer.from(given, 'base64url');
    if (got.length !== right.length || !timingSafeEqual(got, right)) throw gone();
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  };
  const gone = () => new Refusal(404, 'not-found', 'This address has run out.', 'Open the mail again.');
  const thingOf = (thing: Exclude<SignedThing, { face: string }>): Thing => ('message' in thing ? { message: thing.message } : { draft: thing.draft });

  /** Keeps the person, the grant and a new session, all in one step. Before it nothing of them is written down. `root`: the sign-in that one more permission was asked from. `mark`: of the address in the log. */
  const letIn = async (kind: GrantKind, held: Tokens, client: string, asked: string | null, root: string | null, mark: string | null): Promise<{ person: string; session: string; until: number }> => {
    if (SCOPES[kind].some((scope) => scope !== 'offline_access' && !held.scopes.includes(scope))) throw kind === 'defty' ? new Refusal(403, 'permission-missing', 'Deft did not allow Email to ask Defty.', 'Perhaps it was switched off meanwhile. An owner or admin turns it on in Deft, in Settings > AI. It is not for guests.')
      : new Refusal(403, 'permission-missing', 'Deft did not give Email all it needs.', 'Sign in again and leave the permissions as they are.');
    const at = now();
    const says = await deft.ping(held.access).catch((error: unknown) => { throw notAMember(error) ? refused() : error instanceof DeftSaysNo ? over() : error; });
    if (kind === 'basic') atHome(says.workspace, mark);
    const context = kind === 'basic' ? await deft.call(held.access, 'platform_context', {}) as Context : null;
    if (context && (context.org?.id !== says.workspace || context.user?.id !== says.person)) throw new Refusal(502, 'deft-away', 'Deft gave two different answers about who you are.', 'Try again.');
    const done = db.transaction(() => {
      let person: PersonRow | undefined;
      if (context) {
        // Somebody of another workspace may have been the first while we asked.
        atHome(says.workspace, mark);
        if (home() === null) {
          if (!mayTake) {
            if (!['owner', 'admin'].includes(context.user!.role)) throw new Refusal(403, 'not-an-admin', 'Only an owner or admin of your workspace can open this Email for it.', 'Ask one of them to open the same address.');
            store.setMeta(OPENED, String(at));
          }
          store.setMeta(HOME, says.workspace);
          log(`This server now belongs to the workspace ${says.workspace} of Deft. Nobody of another one can sign in.`);
        }
        person = save(context.org!, context.user!, at);
      } else {
        // One more permission signs nobody in: they may have signed out while they were at Deft.
        if (!db.prepare('SELECT 1 FROM sessions WHERE coalesce(root, id) = ? AND person = ? AND refused = 0 AND until > ?').get(root, asked, at)) throw new Refusal(401, 'sign-in', 'You are signed out, so this permission was not kept.', 'Sign in with Deft, then ask for it again.');
        person = byDeft.get(config.deft.url, says.workspace, says.person);
        if (person?.id === asked && person?.standing !== 'in') throw without(person!.id, 'basic');
        if (!person || person.id !== asked) throw new Refusal(403, 'another-person', 'In Deft you are signed in as somebody else.', 'Change to your own account in Deft and try again.');
      }
      const { id } = person, before = grantGet.get(id, kind), old = before && openGrant(id, kind, before);
      putGrant(id, kind, { ...held, client });
      if (kind === 'basic') db.prepare("UPDATE people SET standing = 'in', refused_at = NULL, checked_at = ? WHERE id = ?").run(at, id);
      return { person: id, old, ...newSession(id, root) };
    }).immediate();
    if (!noHome()) door = null;
    if (done.old) void deft.drop(done.old);
    return done;
  };

  const auth: Auth & Inner = {
    check,
    async who(request, name, params, ours = false) {
      if (name === 'signed') {
        const { t, w: [kind, id], u } = readSigned(params.what ?? '');
        if (u <= now()) throw gone();
        let who = kind === 's' ? bySession(id) : agentWho(id, agentById.get(id));
        await check(who.person.id, 'read');
        who = still(who);
        // A face is given out only to those who see the person.
        if (!('face' in t)) access.must(who, 'read', thingOf(t));
        return who;
      }
      const route = api[name] as { method: string; open?: boolean; agent?: AgentRight };
      const token = /^Bearer ([A-Za-z0-9_-]{20,200})$/.exec(request.headers.get('authorization') ?? '')?.[1];
      if (!token) { if (route.open) return null; throw signIn(); }
      // Somebody whose session has ended signs in again with the old one still in the header.
      if (route.open) try { const who = bySession(hash(token)); await check(who.person.id, 'work'); return still(who); } catch (error) { if (error instanceof Refusal && error.status === 401) return null; throw error; }
      // What only an owner or admin may see is not shown on the role of yesterday.
      const need: Need = name !== 'server' && (route.method === 'GET' || READS.has(name)) ? 'read' : 'work';
      if (token.startsWith('ea_')) {
        // Not looked up, so nobody can try out here which keys there are.
        if (!ours) throw signIn();
        const who = byKey(token);
        await check(who.person.id, need);
        const now = still(who);
        if (!route.agent || !now.may.includes(route.agent)) throw notAllowed('This key does not have the right to do that.', 'The person can make a key with more rights.');
        return now;
      }
      const who = bySession(hash(token));
      // Signing out always works.
      if (name === 'signOut') return who;
      await check(who.person.id, need);
      return still(who);
    },
    async agent(key, need) { const who = byKey(key); await check(who.person.id, need); return still(who); },
    alive(who) {
      if (!here(byId.get(who.person.id))) return false;
      try { if (who.is === 'agent') return agentById.get(who.agent) !== undefined; const row = sessionGet.get(who.session); return row !== undefined && !row.refused && row.until > now(); }
      catch { return false; }
    },
    still,
    standing: (id) => here(byId.get(id))?.standing ?? 'known',
    person: (id) => here(byId.get(id)),
    colleague: (of, deftPerson) => auth.colleagues(of).find((one) => one.deftPerson === deftPerson) ?? null,
    // Deft shows a guest only some people, and this server can not tell which.
    colleagues: (of) => listed.all(of.deft, of.workspace).filter((one) => of.role !== 'guest' || one.id === of.id),
    async call(person, tool, args, last, signal) {
      const kind: GrantKind = TOOLS[tool];
      if (!kind) throw new Error('this tool is not on the list');
      await check(person, 'work');
      const had = grantGet.get(person, kind)?.id;
      // Whether this very question is out without an answer. What is asked around it, as for a new token after a 401, says nothing about that.
      let left = false;
      try {
        const answer = await withToken(person, kind, (access) => deft.call(access, tool, args, () => { last?.(); left = true; }, signal).catch((error: unknown) => { left &&= error instanceof DeftAway && error.sent; throw error; }));
        // Deft lists at most 200 people. Somebody found by their name is known from then on.
        if (tool === 'member_list') { const { workspace, workspaceName } = byId.get(person)!; for (const one of answer as Told[]) save({ id: workspace, name: workspaceName }, one, now()); }
        return answer;
      } catch (error) {
        const no = error instanceof DeftSaysNo && (error.answered === 401 || error.answered === 403), gone = kind !== 'basic' && had !== undefined && grantGet.get(person, kind) === undefined;
        // Perhaps the person was removed a moment ago. This asks, and ends everything if it is so.
        if (no || gone) await check(person, 'send');
        // They are a guest by now. Asking for the permission once more would lead nowhere, and it counts again when they are a member again.
        if (kind === 'defty' && (no || gone) && byId.get(person)!.role === 'guest') throw noGuests();
        // They are in, so it is only this grant that is dead. It is forgotten, and asked for again.
        if (no && kind !== 'basic') { lose(person, kind, had ?? ''); throw needs(kind); }
        throw error instanceof DeftAway && error.sent && !left ? new DeftAway(false) : error;
      }
    },
    has: (person, kind) => grantGet.get(person, kind) !== undefined,
    upload: (prepared, bytes, last) => deft.upload(prepared, bytes, last),
    begin({ purpose, browser, person, data }) {
      const state = secret(), at = now();
      db.prepare('DELETE FROM begun WHERE until < ?').run(at);
      // Anybody can begin one. Only the newest are kept, so nobody can fill the file or lock the others out.
      db.prepare('DELETE FROM begun WHERE rowid <= (SELECT rowid FROM begun ORDER BY rowid DESC LIMIT 1 OFFSET 5000)').run();
      db.prepare('INSERT INTO begun VALUES (?, ?, ?, ?, ?, ?)').run(hash(state), purpose, hash(browser), person, vault.seal(data, `begun ${hash(state)}`), at + 10 * MINUTE);
      return state;
    },
    end({ purpose, browser, state }) {
      // Taken out before it is looked at: whatever is wrong with it, it works once.
      const row = db.prepare('DELETE FROM begun WHERE state = ? RETURNING *').get(hash(state)) as { purpose: string; browser: string; person: string | null; sealed: Buffer; until: number } | undefined;
      if (!row || row.until < now() || row.purpose !== purpose || row.browser !== hash(browser)) throw new Refusal(400, 'sign-in-over', 'This sign-in is over, or it was begun in another browser.', 'Begin again from the start.');
      return { person: row.person, data: vault.open(row.sealed, `begun ${hash(state)}`) };
    },
    sign: (who, thing, minutes = 10) => signed(who, thing, now() + minutes * MINUTE),
    face: (who, picture) => (picture === null ? null : signed(who, { face: picture }, (Math.floor(now() / DAY) + 2) * DAY).address),
    signed: (what) => readSigned(what).t,
    newKey() { const key = `ea_${secret()}`; return { key, hash: hash(key) }; },
    due,
    settings: (id) => ({ ...DEFAULTS, ...JSON.parse(byId.get(id)?.settings ?? '{}') as Partial<Settings> }),

    look: () => deft.look(), makeDoor,
    signInParts: {
      async start({ browser, alsoFor }, who, code) {
        if (alsoFor && who?.is !== 'person') throw signIn();
        // Once the server has its workspace, a code says nothing any more.
        const mark = code && !alsoFor && noHome() ? markOf(code) : null;
        if (alsoFor === 'defty' && who!.person.role === 'guest') throw noGuests();
        const kind: GrantKind = alsoFor ?? 'basic', client = await clientFor(kind), verifier = secret();
        const state = auth.begin({ purpose: 'deft', browser, person: alsoFor ? who!.person.id : null, data: { kind, verifier, client: client.id, root: alsoFor && who?.is === 'person' ? rootOf(who.session) ?? null : null, mark } });
        return { url: await deft.consent({ client: client.id, redirect, kind, state, verifier }) };
      },
      async finish({ code, state, browser }) {
        const { person: asked, data: { kind, verifier, client, root = null, mark = null } } = auth.end<{ kind: GrantKind; verifier: string; client: string; root?: string | null; mark?: string | null }>({ purpose: 'deft', state, browser });
        let held: Tokens;
        try { held = await deft.trade({ client, redirect, code, verifier }); }
        catch (error) { throw error instanceof DeftSaysNo ? over() : error; }
        // Whatever goes wrong from here on, nobody needs these tokens any more.
        const session = await letIn(kind, held, client, asked, root, mark).catch((error: unknown) => { void deft.drop(held); throw error; });
        if (kind === 'basic') {
          await learn(byId.get(session.person)!, held.access).catch(() => {});
          inside.emit('allowed', session.person);
        }
        return { session: session.session, until: session.until };
      },
      out(who) { if (who.is === 'person') { db.prepare('DELETE FROM sessions WHERE coalesce(root, id) = ?').run(rootOf(who.session) ?? who.session); inside.emit('session-ended', who.person.id); } },
    },
  };
  return auth;
}

/** As what this server is known to Deft: at this address of its API, and with this way back. `scopes`: what it may ask for. The first ones did not write that down. */
type Client = { api: string; redirect: string; id: string; scopes?: string[] };
/** What only this folder uses. */
type Inner = { signInParts: SignInParts; due(): Promise<string[]>; look(): Promise<string>; makeDoor(): string | null };
type SignInParts = {
  /** `code`: from the address in the log. */
  start(it: { browser: string; alsoFor?: Exclude<GrantKind, 'basic'> }, who: Who | null, code: string | null): Promise<{ url: string }>;
  finish(it: { code: string; state: string; browser: string }): Promise<{ session: string; until: number }>;
  out(who: Who): void;
};

const DEFAULTS: Settings = { undoSeconds: 10, pictures: 'ask', theme: 'system', notify: 'needs', archive: false };

/** The page gives the code of the address in the log here, and nowhere else. */
const DOOR = 'x-email-door';

/** At the start the log says how it stands with Deft, and gives the address that opens the server when it has no workspace yet. What is kept for people who are gone is looked at once a day, and at the start. */
export const start = (deps: Deps) => { const { look, due, makeDoor } = deps.auth as Auth & Inner, address = makeDoor(); if (address) deps.log(address); void look().then((words) => { if (!deps.stopping.aborted) deps.log(words); }).catch(() => {}); return tidying(deps, due); };

export const routes = (deps: Deps): Routes<'auth'> => {
  const { config, store, access, events, backup } = deps;
  const { signInParts } = deps.auth as Auth & Inner;
  const row = store.db.prepare<[string], { person: string; picture: string | null; workspace_name: string }>('SELECT person, picture, workspace_name FROM people WHERE id = ?');
  return {
    signInStart: ({ in: given, who, request }) => signInParts.start(given, who, request.headers.get(DOOR)),
    signInFinish: ({ in: given }) => signInParts.finish(given),
    signOut({ who }) { signInParts.out(who); return { ok: true }; },
    me({ who }) {
      const { person, picture, workspace_name } = row.get(who.person.id)!;
      const mailboxes = access.mailboxes(who);
      return {
        person: { id: person, name: who.person.name, email: who.person.email, picture: deps.auth.face(who, picture) }, workspace: { id: who.person.workspace, name: workspace_name, url: config.deft.url }, role: who.person.role,
        // Read before the rest: what changes meanwhile comes again over the stream.
        event: events.newest(), server: store.server(), from: store.meta('restored from'), settings: deps.auth.settings(who.person.id),
        mailboxes: mailboxes.map((id) => store.mailboxFor(who.person.id, id)!), labels: mailboxes.flatMap((id) => store.labels(id)),
      };
    },
    settings({ who, in: given }) {
      const next = { ...deps.auth.settings(who.person.id), ...given };
      store.db.prepare('UPDATE people SET settings = ? WHERE id = ?').run(JSON.stringify(next), who.person.id);
      return next;
    },
    server: () => backup.status(),
  };
};
