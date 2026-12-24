/** What a person can choose from when something goes to Deft: the projects, the people, who reads a page, and what must be allowed first. */
import type { Who } from '../auth/access.ts';
import type { Answer, Deps } from '../http.ts';
import { linksWhere, workspaceName } from './rows.ts';
import { seenBy } from './words.ts';

type Project = { id: string; name: string };
const FRESH = 5 * 60_000;
/** When Deft is slow, what it said before is good enough. */
export const SOON = { ms: 2000 };

export async function places(deps: Deps, { person }: Who): Promise<Answer<'places'>> {
  const { store, auth } = deps, { db, now } = store, workspace = workspaceName(deps, person);
  const kept = db.prepare('SELECT projects, at FROM deft_projects WHERE person = ?').get(person.id) as { projects: string; at: number } | undefined;
  let projects = kept ? JSON.parse(kept.projects) as Project[] : [];
  if (!kept || Math.abs(now() - kept.at) > FRESH) {
    const asked = (async () => {
      const all = (await auth.call(person.id, 'project_list', { limit: 100 }) as (Project & { is_archived?: boolean })[]).filter((one) => !one.is_archived).map(({ id, name }) => ({ id, name }));
      db.prepare('INSERT INTO deft_projects VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET projects = excluded.projects, at = excluded.at').run(person.id, JSON.stringify(all), now());
      return all;
    })().catch(() => projects);
    let clock: ReturnType<typeof setTimeout> | undefined;
    projects = await (kept ? Promise.race([asked, new Promise<Project[]>((done) => { clock = setTimeout(() => done(projects), SOON.ms); })]) : asked);
    clearTimeout(clock);
  }
  // The project of the last task from a mail comes first: it is the one that is chosen when nothing else says which.
  const [last] = linksWhere(deps, "l.person = ? AND l.kind = 'task' AND l.state = 'made' ORDER BY l.at DESC LIMIT 1", person.id), used = last && (JSON.parse(last.asked) as { project?: string }).project;
  projects = [...projects.filter((one) => one.id === used), ...projects.filter((one) => one.id !== used)];
  return {
    projects: projects.map((one) => ({ ...one, seenBy: seenBy.project(workspace) })),
    people: auth.colleagues(person).map((one) => ({ id: one.deftPerson, name: one.name, email: one.email, picture: one.picture })),
    pages: [{ audience: 'me', seenBy: seenBy.me }, ...(person.role === 'guest' ? [] : [{ audience: 'team' as const, seenBy: seenBy.team(workspace) }])],
    canAskDefty: false, filesAsk: !auth.has(person.id, 'files'), eventsAsk: !auth.has(person.id, 'events'),
  };
}
