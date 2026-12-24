/**
 * Who is here, and does Deft still let them in.
 * People sign in with Deft (OAuth with PKCE). Deft says who they are; this server keeps two kinds of things: Deft's grants, sealed, and its own sessions, as hashes.
 * `check` is the one function that stands between a person and any work done for them.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { api, type Api, type Me } from '../../shared/api.ts';
import type { z } from 'zod';
import { CannotStart, onThisMachine, type Config } from '../config.ts';
import { notAllowed, Refusal, signIn, type Deps, type Routes } from '../http.ts';
import { newId, secret, sha256 } from '../store/cipher.ts';
import type { Store } from '../store/index.ts';
import type { Access, AgentRight, Person, Thing, Who } from './access.ts';
import { createDeft, DeftAway, DeftSaysNo, SCOPES, TOOLS, type GrantKind, type Tokens, type Tool } from './deft.ts';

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
export type SignedThing = ({ message: string } | { draft: string }) & { part: string };

export type Auth = {
  /** Used by http.ts: who sends this request, and is it still allowed. */
  who(request: Request, route: keyof Api, params: Record<string, string>): Promise<Who | null>;
  /**
   * May the server do this for this person now? Asks Deft when the last yes is older than five minutes, and always before a send. Throws a refusal with words for a person.
   * Work in the background calls it with 'work' before each round, and again when a round takes longer than five minutes.
   */
  check(person: string, need: Need): Promise<void>;
  /** The person behind an agent's key, for the MCP endpoint. */
  agent(key: string, need: Need): Promise<Who & { is: 'agent' }>;
  /** Is this session or key still good? Without asking Deft. */
  alive(who: Who): boolean;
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
  /** Calls one tool of Deft for a person. Throws DeftSaysNo or DeftAway. `needs-files` and `needs-events` mean that the person must be asked for one more permission. */
  call(person: string, tool: Tool, args: Record<string, unknown>): Promise<unknown>;
  has(person: string, kind: GrantKind): boolean;
  upload(prepared: { upload_url: string; headers: Record<string, string> }, bytes: Uint8Array<ArrayBuffer>): Promise<void>;
  /** The first half of a sign-in anywhere: keeps `data` for ten minutes and gives the `state` to send along. */
  begin(it: { purpose: string; browser: string; person: string | null; data: unknown }): string;
  /** The second half: works once, for the same purpose and the same browser. */
  end<T>(it: { purpose: string; browser: string; state: string }): { person: string | null; data: T };
  /** An address a browser can open by itself, for one thing and one session, for some minutes. Check `may` before you make one. */
  sign(who: Who, thing: SignedThing, minutes?: number): { address: string; until: number };
  /** What a signed address opens. http.ts has checked it already when the route is called. */
  signed(what: string): SignedThing;
  newKey(): { key: string; hash: string };
  /** What the person chose, with our own choice for the rest. */
  settings(person: string): Settings;
};
export type Settings = z.infer<typeof Me>['settings'];

const refused = () => new Refusal(401, 'refused', 'Deft no longer lets you in.', 'Ask the owner of your workspace.');
const again = () => new Refusal(401, 'sign-in-again', 'Your sign-in at Deft has ended. Reading, new mail and scheduled mail wait until you sign in again.', 'Sign in with Deft again. Nothing is lost.');
const elsewhere = () => new Refusal(403, 'another-workspace', 'This Email belongs to another workspace of Deft.', 'Open the Email of your own workspace, or sign in to Deft with your account there.');
const hash = (value: string) => sha256(value).toString('hex');
/** Changing requests that only read. They go on while Deft cannot be reached. */
const READS = new Set<keyof Api>(['threadsById', 'addresses']);

export function createAuth({ config, store, access, inside, log }: Pick<Deps, 'config' | 'store' | 'access' | 'inside' | 'log'>): Auth & { signInParts: SignInParts } {
  const { db, vault, now } = store;
  const deft = createDeft(config, now);
  const redirect = `${config.url}/signed-in`;

  // ── The one workspace of this server ──────────────────────────
  const HOME = 'workspace', kept = store.meta(HOME);
  if (config.workspace && kept && config.workspace !== kept) throw new CannotStart(`This data belongs to the workspace ${kept} of Deft, but DEFT_EMAIL_WORKSPACE says ${config.workspace}. Set it to ${kept}, or give the other workspace a server with a folder of its own (DEFT_EMAIL_DATA).`);
  if (config.workspace && !kept) store.setMeta(HOME, config.workspace);
  /** Only a server that nobody else can open may take the first workspace that comes. */
  const mayTake = onThisMachine(config.url);
  if (!config.workspace && !mayTake) log('DEFT_EMAIL_WORKSPACE is not set, so nobody can sign in. Set it to the id Deft has for your workspace. Whoever tries to sign in is told the id.');
  const home = () => config.workspace ?? (mayTake ? store.meta(HOME) : null);
  /** Lets this workspace in, or says why not. Asked before anything about the person is kept, and once more in the step that keeps it. */
  const atHome = (workspace: string) => {
    const ours = home() ?? store.meta(HOME);
    if (ours && ours !== workspace) throw elsewhere();
    if (!config.workspace && !mayTake) throw new Refusal(403, 'workspace-not-set', 'This Email does not know yet which workspace it belongs to.', `Ask the owner of the server to set DEFT_EMAIL_WORKSPACE to ${workspace} and to start it again.`);
  };

  // ── People ────────────────────────────────────────────────────
  const COLUMNS = `id, deft, workspace, person AS deftPerson, name, email, picture, role, workspace_name AS workspaceName, standing, checked_at AS checkedAt, profile_at AS profileAt, settings`;
  const byId = db.prepare<[string], PersonRow>(`SELECT ${COLUMNS} FROM people WHERE id = ?`);
  const byDeft = db.prepare<[string, string, string], PersonRow>(`SELECT ${COLUMNS} FROM people WHERE deft = ? AND workspace = ? AND person = ?`);
  const listed = db.prepare<[string, string], PersonRow>(`SELECT ${COLUMNS} FROM people WHERE deft = ? AND workspace = ? AND listed_at IS NOT NULL ORDER BY name COLLATE NOCASE`);
  const here = (row: PersonRow | undefined): PersonRow | null => (row && row.deft === config.deft.url && row.workspace === home() ? row : null);

  type Told = { id: string; name: string | null; email: string | null; role: string };
  type Context = { org?: { id: string; name: string }; user?: Told };
  const ROLES = ['owner', 'admin', 'member', 'guest'];
  const remember = db.prepare(`INSERT INTO people (id, deft, workspace, person, name, email, role, workspace_name, listed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (deft, workspace, person) DO UPDATE SET name = excluded.name, email = CASE excluded.email WHEN '' THEN email ELSE excluded.email END, role = excluded.role,
      workspace_name = excluded.workspace_name, listed_at = coalesce(excluded.listed_at, listed_at)`);
  const save = (workspace: { id: string; name: string }, told: Told, listedAt: number | null): PersonRow => {
    remember.run(newId('p'), config.deft.url, workspace.id, told.id, told.name || told.email || 'Somebody', told.email ?? '', ROLES.includes(told.role) ? told.role : 'guest', workspace.name, listedAt);
    return byDeft.get(config.deft.url, workspace.id, told.id)!;
  };

  /** Name, email and role of the person, and who else is in the workspace. */
  const learn = async (person: PersonRow, access: string): Promise<PersonRow> => {
    const context = await deft.call(access, 'platform_context', {}) as Context;
    if (context.org?.id !== person.workspace || context.user?.id !== person.deftPerson) throw new DeftSaysNo(200, 'another-person', '');
    const workspace = { id: context.org.id, name: context.org.name };
    const members = await deft.call(access, 'member_list', { include_agents: false, limit: 200 }) as (Told & { is_active?: boolean })[];
    db.transaction(() => {
      const at = now();
      for (const member of members) save(workspace, member, at);
      // A guest is not shown everybody, and a long list is cut: only a full list says who has left.
      if (context.user!.role !== 'guest' && members.length < 200) db.prepare('UPDATE people SET listed_at = NULL WHERE deft = ? AND workspace = ? AND listed_at < ?').run(config.deft.url, person.workspace, at);
      save(workspace, context.user!, at);
      db.prepare('UPDATE people SET profile_at = ? WHERE id = ?').run(at, person.id);
    })();
    return byId.get(person.id)!;
  };

  // ── Grants ────────────────────────────────────────────────────
  type GrantRow = { id: string; sealed: Buffer; state: 'good' | 'refreshing' };
  const grantGet = db.prepare<[string, string], GrantRow>('SELECT id, sealed, state FROM grants WHERE person = ? AND kind = ?');
  const openGrant = (person: string, kind: GrantKind, row: GrantRow) => vault.open<Tokens & { client: string }>(row.sealed, `grant ${person} ${kind}`);
  const putGrant = (person: string, kind: GrantKind, held: Tokens & { client: string }) => {
    db.prepare("INSERT INTO grants (person, kind, id, sealed, state) VALUES (?, ?, ?, ?, 'good') ON CONFLICT DO UPDATE SET id = excluded.id, sealed = excluded.sealed, state = 'good'").run(person, kind, newId('g'), vault.seal(held, `grant ${person} ${kind}`));
  };
  /** The grant is gone. Without the basic one the person must sign in again; that never means that Deft refused them. */
  const lose = (person: string, kind: GrantKind) => {
    db.transaction(() => {
      db.prepare('DELETE FROM grants WHERE person = ? AND kind = ?').run(person, kind);
      if (kind === 'basic') db.prepare("UPDATE people SET standing = 'signed-out' WHERE id = ? AND standing = 'in'").run(person);
    })();
    if (kind === 'basic') inside.emit('stopped', person, 'signed-out');
  };
  // The server stopped while Deft was answering: that refresh token may be used up, so it is not tried again.
  for (const { person, kind } of db.prepare("SELECT person, kind FROM grants WHERE state = 'refreshing'").all() as { person: string; kind: GrantKind }[]) lose(person, kind);

  const refreshing = new Map<string, Promise<Tokens & { client: string }>>();
  /** A refresh token works once: one refresh at a time, written down before it is used. Any answer but a clear one ends the grant. */
  const refresh = (person: string, kind: GrantKind): Promise<Tokens & { client: string }> => {
    const key = `${person} ${kind}`;
    const running = refreshing.get(key);
    if (running) return running;
    const one = (async () => {
      const row = grantGet.get(person, kind);
      if (!row || row.state !== 'good') throw again();
      const held = openGrant(person, kind, row);
      // Is Deft there at all? A token that is thrown into the dark would sign the person out for nothing.
      await deft.ping(held.access).catch((error: unknown) => { if (error instanceof DeftAway) throw error; });
      if (db.prepare("UPDATE grants SET state = 'refreshing' WHERE id = ?").run(row.id).changes === 0) {
        // Signed in again while we asked.
        const newer = grantGet.get(person, kind);
        if (!newer) throw again();
        return openGrant(person, kind, newer);
      }
      try {
        const fresh = { ...await deft.refresh(held.client, held.refresh), client: held.client };
        // Signed in again meanwhile: the newer grant stays.
        const kept = db.prepare("UPDATE grants SET sealed = ?, state = 'good' WHERE id = ?").run(vault.seal(fresh, `grant ${person} ${kind}`), row.id).changes === 1;
        return kept ? fresh : openGrant(person, kind, grantGet.get(person, kind)!);
      } catch (error) {
        if (error instanceof DeftAway && !error.sent) { db.prepare("UPDATE grants SET state = 'good' WHERE id = ?").run(row.id); throw error; }
        if (grantGet.get(person, kind)?.id === row.id) lose(person, kind);
        throw kind === 'basic' ? again() : needs(kind);
      }
    })().finally(() => refreshing.delete(key));
    refreshing.set(key, one);
    return one;
  };
  const needs = (kind: GrantKind) => new Refusal(403, `needs-${kind}`, kind === 'files' ? 'Deft must first allow Email to save files.' : 'Deft must first allow Email to make events.', 'Give the permission in Deft, then try again.');
  const tokenFor = async (person: string, kind: GrantKind): Promise<Tokens> => {
    const row = grantGet.get(person, kind);
    if (!row) throw kind === 'basic' ? again() : needs(kind);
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
  const asking = new Map<string, Promise<'yes' | 'away'>>();
  let away = -Infinity;
  const refuse = (person: string) => {
    db.transaction(() => {
      db.prepare("UPDATE people SET standing = 'refused', checked_at = NULL WHERE id = ?").run(person);
      db.prepare('UPDATE sessions SET refused = 1 WHERE person = ?').run(person);
      db.prepare('UPDATE agents SET ended_at = ? WHERE person = ? AND ended_at IS NULL').run(now(), person);
    })();
    log('Deft refused a person. Their sessions, keys and sync have ended.');
    inside.emit('stopped', person, 'refused');
  };
  const ask = (person: PersonRow): Promise<'yes' | 'away'> => {
    const running = asking.get(person.id);
    if (running) return running;
    const one = (async () => {
      const at = now();
      try {
        const says = await withToken(person.id, 'basic', (access) => deft.ping(access));
        if (says.workspace !== person.workspace || says.person !== person.deftPerson) { lose(person.id, 'basic'); throw again(); }
        away = -Infinity;
        db.prepare("UPDATE people SET checked_at = ? WHERE id = ? AND standing = 'in'").run(at, person.id);
        if (at - (person.profileAt ?? 0) > HOUR) void withToken(person.id, 'basic', (access) => learn(person, access)).catch(() => {});
        return 'yes' as const;
      } catch (error) {
        if (error instanceof DeftAway) { away = now(); return 'away' as const; }
        if (!(error instanceof DeftSaysNo)) throw error;
        // 403 is Deft's word for "not a member any more". It uses the same number for a token of another address, which is only a wrong setting.
        if (error.answered === 403 && !/audience|revoked/i.test(error.said)) { refuse(person.id); throw refused(); }
        lose(person.id, 'basic');
        throw again();
      }
    })().finally(() => asking.delete(person.id));
    asking.set(person.id, one);
    return one;
  };

  const check: Auth['check'] = async (id, need) => {
    let person = here(byId.get(id));
    if (!person || person.standing === 'known') throw signIn();
    if (person.standing === 'refused') throw refused();
    if (person.standing === 'signed-out') throw again();
    // A yes from the future comes from a clock that was set back. It counts for nothing.
    const age = person.checkedAt === null || person.checkedAt > now() ? Infinity : now() - person.checkedAt;
    if (need !== 'send' && age < BELIEVED) {
      if (age > ASK_EARLY && now() - away > QUIET) ask(person).catch(() => {});
      return;
    }
    // An answer that is already on its way may have been given before the person was removed.
    if (need === 'send') await asking.get(id)?.catch(() => {});
    person = here(byId.get(id))!;
    const answer = need !== 'send' && now() - away < QUIET ? 'away' : await ask(person);
    if (answer === 'yes') return;
    if (need === 'read' && age < WITHOUT_DEFT) return;
    throw new DeftAway(false);
  };

  // ── Sessions, keys, signed addresses ──────────────────────────
  const sessionGet = db.prepare<[string], { person: string; seen_at: number; until: number; refused: number }>('SELECT person, seen_at, until, refused FROM sessions WHERE id = ?');
  const agentGet = db.prepare<[string], { id: string; person: string; name: string; may: string; used_at: number | null }>('SELECT id, person, name, may, used_at FROM agents WHERE key = ? AND ended_at IS NULL');
  const agentById = db.prepare<[string], { person: string; name: string; may: string }>('SELECT person, name, may FROM agents WHERE id = ? AND ended_at IS NULL');
  const toPerson = (row: PersonRow): Person => ({ id: row.id, workspace: row.workspace, deft: row.deft, name: row.name, email: row.email, role: row.role });
  const newSession = (person: string) => {
    const value = `es_${secret()}`, at = now(), until = at + SESSION;
    db.prepare('DELETE FROM sessions WHERE until < ?').run(at);
    db.prepare('INSERT INTO sessions (id, person, made_at, seen_at, until) VALUES (?, ?, ?, ?, ?)').run(hash(value), person, at, at, until);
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

  const signing = vault.key('signed addresses 1');
  const mark = (payload: string) => createHmac('sha256', signing).update(payload).digest();
  type Signed = { t: SignedThing; w: ['s' | 'a', string]; u: number };
  const readSigned = (what: string): Signed => {
    const [payload = '', given = ''] = what.split('.');
    const right = mark(payload), got = Buffer.from(given, 'base64url');
    if (got.length !== right.length || !timingSafeEqual(got, right)) throw gone();
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  };
  const gone = () => new Refusal(404, 'not-found', 'This address has run out.', 'Open the mail again.');
  const thingOf = (thing: SignedThing): Thing => ('message' in thing ? { message: thing.message } : { draft: thing.draft });

  /** Keeps the person, the grant and a new session, all in one step. Before it nothing of them is written down. */
  const letIn = async (kind: GrantKind, held: Tokens, client: string, asked: string | null): Promise<{ person: string; session: string; until: number }> => {
    if (SCOPES[kind].some((scope) => scope !== 'offline_access' && !held.scopes.includes(scope))) throw new Refusal(403, 'permission-missing', 'Deft did not give Email all it needs.', 'Sign in again and leave the permissions as they are.');
    const at = now();
    const says = await deft.ping(held.access).catch((error: unknown) => { throw error instanceof DeftSaysNo ? refused() : error; });
    if (kind === 'basic') atHome(says.workspace);
    const context = kind === 'basic' ? await deft.call(held.access, 'platform_context', {}) as Context : null;
    if (context && (context.org?.id !== says.workspace || context.user?.id !== says.person)) throw new Refusal(502, 'deft-away', 'Deft gave two different answers about who you are.', 'Try again.');
    const done = db.transaction(() => {
      let person: PersonRow | undefined;
      if (context) {
        // Somebody of another workspace may have been the first while we asked.
        atHome(says.workspace);
        if (home() === null) { store.setMeta(HOME, says.workspace); log(`This server now belongs to the workspace ${says.workspace} of Deft. Nobody of another one can sign in.`); }
        person = save(context.org!, context.user!, at);
      } else {
        person = byDeft.get(config.deft.url, says.workspace, says.person);
        if (!person || person.id !== asked || person.standing !== 'in') throw new Refusal(403, 'another-person', 'In Deft you are signed in as somebody else.', 'Change to your own account in Deft and try again.');
      }
      const { id } = person, before = grantGet.get(id, kind), old = before && openGrant(id, kind, before);
      putGrant(id, kind, { ...held, client });
      if (kind === 'basic') db.prepare("UPDATE people SET standing = 'in', checked_at = ? WHERE id = ?").run(at, id);
      return { person: id, old, ...newSession(id) };
    }).immediate();
    if (done.old) void deft.drop(done.old);
    return done;
  };

  const auth: Auth & { signInParts: SignInParts } = {
    check,
    async who(request, name, params) {
      if (name === 'signed') {
        const { t, w: [kind, id], u } = readSigned(params.what ?? '');
        if (u <= now()) throw gone();
        const who = kind === 's' ? bySession(id) : agentWho(id, agentById.get(id));
        await check(who.person.id, 'read');
        access.must(who, 'read', thingOf(t));
        return who;
      }
      const route = api[name] as { method: string; open?: boolean; agent?: AgentRight };
      const token = /^Bearer ([A-Za-z0-9_-]{20,200})$/.exec(request.headers.get('authorization') ?? '')?.[1];
      if (!token) { if (route.open) return null; throw signIn(); }
      // Somebody whose session has ended signs in again with the old one still in the header.
      if (route.open) try { const who = bySession(hash(token)); await check(who.person.id, 'work'); return who; } catch (error) { if (error instanceof Refusal && error.status === 401) return null; throw error; }
      const need: Need = route.method === 'GET' || READS.has(name) ? 'read' : 'work';
      if (token.startsWith('ea_')) {
        const who = byKey(token);
        await check(who.person.id, need);
        if (!route.agent || !who.may.includes(route.agent)) throw notAllowed('This key does not have the right to do that.', 'The person can make a key with more rights.');
        return who;
      }
      const who = bySession(hash(token));
      // Signing out always works.
      if (name === 'signOut') return who;
      await check(who.person.id, need);
      // What only an owner or admin may see wants a role that is as fresh as the rest.
      if (name === 'server') {
        const row = byId.get(who.person.id)!;
        if (now() - (row.profileAt ?? 0) > BELIEVED) who.person = toPerson(await withToken(row.id, 'basic', (access) => learn(row, access)));
      }
      return who;
    },
    async agent(key, need) { const who = byKey(key); await check(who.person.id, need); return who; },
    alive(who) {
      if (!here(byId.get(who.person.id))) return false;
      try { if (who.is === 'agent') return agentById.get(who.agent) !== undefined; const row = sessionGet.get(who.session); return row !== undefined && !row.refused && row.until > now(); }
      catch { return false; }
    },
    standing: (id) => here(byId.get(id))?.standing ?? 'known',
    person: (id) => here(byId.get(id)),
    colleague: (of, deftPerson) => auth.colleagues(of).find((one) => one.deftPerson === deftPerson) ?? null,
    // Deft shows a guest only some people, and this server can not tell which.
    colleagues: (of) => listed.all(of.deft, of.workspace).filter((one) => of.role !== 'guest' || one.id === of.id),
    async call(person, tool, args) {
      const kind: GrantKind = TOOLS[tool];
      if (!kind) throw new Error('this tool is not on the list');
      await check(person, 'work');
      try {
        const answer = await withToken(person, kind, (access) => deft.call(access, tool, args));
        // Deft lists at most 200 people. Somebody found by their name is known from then on.
        if (tool === 'member_list') { const { workspace, workspaceName } = byId.get(person)!; for (const one of answer as Told[]) save({ id: workspace, name: workspaceName }, one, now()); }
        return answer;
      } catch (error) {
        if (error instanceof DeftSaysNo && error.answered === 403) {
          if (kind !== 'basic' && error.why === 'insufficient_scope') { lose(person, kind); throw needs(kind); }
          // Perhaps the person was removed a moment ago. This asks, and ends everything if it is so.
          await check(person, 'send');
        }
        throw error;
      }
    },
    has: (person, kind) => grantGet.get(person, kind) !== undefined,
    upload: (prepared, bytes) => deft.upload(prepared, bytes),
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
    sign(who, thing, minutes = 10) {
      const until = now() + minutes * MINUTE;
      const payload = Buffer.from(JSON.stringify({ t: thing, w: who.is === 'person' ? ['s', who.session] : ['a', who.agent], u: until } satisfies Signed)).toString('base64url');
      return { address: `/api/signed/${payload}.${mark(payload).toString('base64url')}`, until };
    },
    signed: (what) => readSigned(what).t,
    newKey() { const key = `ea_${secret()}`; return { key, hash: hash(key) }; },
    settings: (id) => ({ ...DEFAULTS, ...JSON.parse(byId.get(id)?.settings ?? '{}') as Partial<Settings> }),

    signInParts: {
      async start({ browser, alsoFor }, who) {
        if (alsoFor && who?.is !== 'person') throw signIn();
        const known = store.meta('deft client');
        let client = known ? JSON.parse(known) as { api: string; redirect: string; id: string } : null;
        if (!client || client.api !== config.deft.api || client.redirect !== redirect) {
          client = { api: config.deft.api, redirect, id: await deft.register(redirect) };
          store.setMeta('deft client', JSON.stringify(client));
        }
        const kind: GrantKind = alsoFor ?? 'basic', verifier = secret();
        const state = auth.begin({ purpose: 'deft', browser, person: alsoFor ? who!.person.id : null, data: { kind, verifier, client: client.id } });
        return { url: deft.consent({ client: client.id, redirect, kind, state, verifier }) };
      },
      async finish({ code, state, browser }) {
        const { person: asked, data: { kind, verifier, client } } = auth.end<{ kind: GrantKind; verifier: string; client: string }>({ purpose: 'deft', state, browser });
        let held: Tokens;
        try { held = await deft.trade({ client, redirect, code, verifier }); }
        catch (error) { if (error instanceof DeftSaysNo) throw new Refusal(400, 'sign-in-over', 'Deft did not accept this sign-in.', 'Begin again from the start.'); throw error; }
        // Whatever goes wrong from here on, nobody needs these tokens any more.
        const session = await letIn(kind, held, client, asked).catch((error: unknown) => { void deft.drop(held); throw error; });
        if (kind === 'basic') {
          await learn(byId.get(session.person)!, held.access).catch(() => {});
          inside.emit('allowed', session.person);
        }
        return { session: session.session, until: session.until };
      },
      out(who) { if (who.is === 'person') { db.prepare('DELETE FROM sessions WHERE id = ?').run(who.session); inside.emit('session-ended', who.person.id); } },
    },
  };
  return auth;
}

type SignInParts = {
  start(it: { browser: string; alsoFor?: 'files' | 'events' }, who: Who | null): Promise<{ url: string }>;
  finish(it: { code: string; state: string; browser: string }): Promise<{ session: string; until: number }>;
  out(who: Who): void;
};

const DEFAULTS: Settings = { undoSeconds: 10, pictures: 'ask', theme: 'system', notify: 'needs' };

export const routes = (deps: Deps): Routes<'auth'> => {
  const { config, store, access, events, backup } = deps;
  const { signInParts } = deps.auth as Auth & { signInParts: SignInParts };
  const row = store.db.prepare<[string], { person: string; picture: string | null; workspace_name: string }>('SELECT person, picture, workspace_name FROM people WHERE id = ?');
  return {
    signInStart({ in: given, who }) {
      if (given.way === 'frame') throw new Refusal(409, 'not-yet', 'Deft can not sign you in inside its own page yet.', 'Open Email in its own tab to sign in.');
      return signInParts.start(given, who);
    },
    signInFinish: ({ in: given }) => signInParts.finish(given),
    signOut({ who }) { signInParts.out(who); return { ok: true }; },
    me({ who }) {
      const { person, picture, workspace_name } = row.get(who.person.id)!;
      const mailboxes = access.mailboxes(who);
      return {
        person: { id: person, name: who.person.name, email: who.person.email, picture }, workspace: { id: who.person.workspace, name: workspace_name, url: config.deft.url }, role: who.person.role,
        // Read before the rest: what changes meanwhile comes again over the stream.
        event: events.newest(), server: store.server(), settings: deps.auth.settings(who.person.id),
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
