/** What a person can choose from when something goes to Deft: the projects, the people, who reads a page, and what must be allowed first. */
import type { Who } from '../auth/access.ts';
import type { Answer, Asked, Deps } from '../http.ts';
import { firstFile } from './make.ts';
import { offerFor } from './offer.ts';
import { linksWhere, workspaceName, type Asked as Wish } from './rows.ts';
import { seenBy } from './words.ts';

type Project = { id: string; name: string };
type Person = Who['person'];
const FRESH = 5 * 60_000;
/** Deft gives no more projects than this at once, those that were changed last. */
const LISTED = 100;
/** When Deft is slow, what it said before is good enough. */
export const SOON = { ms: 2000 };

/** Deft shows a guest only some people. Null for everybody else: they see the whole workspace. */
export function shownTo({ store }: Pick<Deps, 'store'>, person: Pick<Person, 'id' | 'role'> & { deftPerson?: string }): Set<string> | null {
  if (person.role !== 'guest') return null;
  const kept = store.db.prepare('SELECT people FROM deft_shown WHERE person = ?').pluck().get(person.id) as string | undefined, me = store.db.prepare('SELECT person FROM people WHERE id = ?').pluck().get(person.id) as string;
  return new Set([me, ...(kept ? JSON.parse(kept) as string[] : [])]);
}

export async function places(deps: Deps, who: Who, { project: words, person: name }: Asked<'places'>['in']): Promise<Answer<'places'>> {
  const { store, auth } = deps, { db, now } = store, { person } = who, workspace = workspaceName(deps, person);
  const list = async (query?: string) => (await auth.call(person.id, 'project_list', { limit: LISTED, ...(query ? { query } : {}) }) as (Project & { is_archived?: boolean })[]).filter((one) => !one.is_archived).map(({ id, name }) => ({ id, name }));
  /** What is known from before counts when Deft is slow. */
  const soon = <T>(asked: Promise<T>, old: T): Promise<T> => {
    let clock: ReturnType<typeof setTimeout> | undefined;
    return Promise.race([asked, new Promise<T>((done) => { clock = setTimeout(() => done(old), SOON.ms); })]).finally(() => clearTimeout(clock));
  };
  /** What was kept is given at once when it is new enough, and when Deft is slow or away. `away` says that it did not come from Deft now. That there was nothing is asked each time: somebody has gone to make the first project, and comes back for it. */
  const known = async <T>(table: 'deft_projects' | 'deft_shown', column: string, none: T, ask: () => Promise<T>): Promise<{ all: T; away: boolean }> => {
    const kept = db.prepare(`SELECT ${column} AS value, at FROM ${table} WHERE person = ?`).get(person.id) as { value: string; at: number } | undefined, old = { all: kept ? JSON.parse(kept.value) as T : none, away: true };
    if (kept && kept.value !== '[]' && Math.abs(now() - kept.at) <= FRESH) return { ...old, away: false };
    const asked = ask().then((all) => { db.prepare(`INSERT INTO ${table} VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET ${column} = excluded.${column}, at = excluded.at`).run(person.id, JSON.stringify(all), now()); return { all, away: false }; }).catch(() => old);
    return kept ? soon(asked, old) : asked;
  };
  const query = words?.trim(), wanted = name?.trim(), offered = offerFor(deps, person.id);
  const [listed, , found, defty] = await Promise.all([
    query ? list(query).then((all) => ({ all, away: false }), () => ({ all: [], away: true })) : known<Project[]>('deft_projects', 'projects', [], () => list()),
    person.role === 'guest' ? known<string[]>('deft_shown', 'people', [], async () => (await auth.call(person.id, 'member_list', { include_agents: false, limit: 200 }) as { id: string }[]).map((one) => one.id)) : null,
    // Whoever is found is known from then on, also to the list below.
    wanted ? (auth.call(person.id, 'member_list', { query: wanted, include_agents: false, limit: 20 }) as Promise<{ id: string }[]>).then((all) => new Set(all.map((one) => one.id)), () => null) : null,
    soon(offered.offer, offered.last ?? null),
  ]);
  // The project of the last task from a mail comes first: it is the one that is chosen when nothing else says which.
  const [last] = linksWhere(deps, "l.person = ? AND l.kind = 'task' AND l.state = 'made' ORDER BY l.at DESC LIMIT 1", person.id), used = last && (JSON.parse(last.asked) as Partial<Wish>).project;
  const projects = [...listed.all.filter((one) => one.id === used), ...listed.all.filter((one) => one.id !== used)];
  return {
    projects: projects.map((one) => ({ ...one, seenBy: seenBy.project(workspace) })), people: colleagues(deps, who).filter((one) => !wanted || (found ? found.has(one.id) : one.name.toLowerCase().includes(wanted.toLowerCase()))),
    pages: [{ audience: 'me', seenBy: seenBy.me }, ...(person.role === 'guest' ? [] : [{ audience: 'team' as const, seenBy: seenBy.team(workspace) }])],
    // What was offered to a member is remembered for a while, and is nothing for somebody who is a guest by now.
    defty: person.role === 'guest' ? null : defty && { ...defty, ask: !auth.has(person.id, 'defty') }, filesAsk: !auth.has(person.id, 'files'), eventsAsk: !auth.has(person.id, 'events'), away: wanted ? !found : listed.away, moreProjects: listed.all.length >= LISTED, firstFile: firstFile(deps, person),
  };
}
/** A guest gets the names of those Deft shows them, and no address but their own. */
function colleagues(deps: Deps, who: Who): Answer<'places'>['people'] {
  const { person } = who, shown = shownTo(deps, person);
  if (!shown) return deps.auth.colleagues(person).map((one) => ({ id: one.deftPerson, name: one.name, email: one.email, picture: deps.auth.face(who, one.picture) }));
  const all = deps.store.db.prepare('SELECT id AS mine, person AS id, name, email, picture FROM people WHERE deft = ? AND workspace = ? AND person IN (SELECT value FROM json_each(?)) ORDER BY name COLLATE NOCASE').all(person.deft, person.workspace, JSON.stringify([...shown])) as { mine: string; id: string; name: string; email: string; picture: string | null }[];
  return all.map(({ mine, ...one }) => ({ ...one, email: mine === person.id ? one.email : '', picture: deps.auth.face(who, one.picture) }));
}
