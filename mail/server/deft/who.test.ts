/** Who is told of what came out of a mail, in a mailbox that several people read: only whom Deft itself shows it to. */
import { afterEach, describe, expect, test } from 'vitest';
import { rig, until, type Page, type Rig } from '../../test/help/server.ts';

let one: Rig;
afterEach(async () => { await one.stop(); });
const bea = { name: 'Bea Oduya', email: 'bea@lanternbooks.example' };
type Link = { id: string; kind: string; title: string; key: string | null; status: string | null; gone: boolean };
async function begin(...readers: string[]) {
  one = await rig();
  const maya = await one.signIn('u_maya'), { box, id } = one.connect('u_maya', 'maya@studio.example');
  box.deliver({ from: bea, subject: 'Samples', messageId: 'a@x.example', at: Date.now() - 60_000 }); box.deliver({ from: bea, subject: 'The fair', messageId: 'b@x.example', at: Date.now() - 120_000 });
  await one.live(id);
  const [thread, other] = one.store.mail(id).list({ list: 'inbox', limit: 5 }).map((row) => row.id) as [string, string], pages: Record<string, Page> = { u_maya: maya };
  for (const person of readers) { pages[person] = await one.signIn(person); one.share(id, person, 'read'); }
  const task = (title: string, more: object = {}, at = thread) => maya.ask('makeTask', { params: { id: at }, in: { key: crypto.randomUUID(), title, text: '', project: 'pr_site', who: null, due: null, ...more } });
  const save = (title: string, audience: 'me' | 'team', at = thread) => maya.ask('makePage', { params: { id: at }, in: { key: crypto.randomUUID(), title, text: 'The uncoated one.', audience } });
  const links = async (as: string, at = thread): Promise<Link[]> => (await pages[as]!.ask('links', { params: { id: at } })).body.links, titles = async (as: string, at = thread) => (await links(as, at)).map((link) => link.title);
  const count = async (as: string, at = thread): Promise<number> => (await pages[as]!.ask('threads', { in: { where: 'inbox' } })).body.threads.find((row: { id: string }) => row.id === at).links;
  /** Opens the thread and waits until Deft was asked for this person. */
  const opens = async (as: string, wanted: string[], at = thread) => { await titles(as, at); await until(async () => JSON.stringify(await titles(as, at)) === JSON.stringify(wanted), `${as} does not get ${wanted.join()}`, 3000); };
  const quietly = () => new Promise((done) => setTimeout(done, 120));
  return { maya, pages, box, id, thread, other, task, save, links, titles, count, opens, quietly };
}
/** Everything a person hears from a number on. */
async function heard(page: Page, after: number, enough: (all: string) => boolean): Promise<{ is: string }[]> {
  const stream = await page.listen(after), all: { is: string }[] = [];
  await until(() => { while (stream.heard.length) all.push(stream.heard.shift()!.event); return enough(JSON.stringify(all)); }, `it was not said: ${JSON.stringify(all)}`);
  await stream.stop();
  return all;
}

describe('a colleague who reads the mailbox', () => {
  test('is told of a task or a page of the team only after Deft has shown it to them', async () => {
    const it = await begin('u_jonas'), first = one.deps.events.newest();
    await it.task('Ask the mill'); await it.save('For all', 'team'); await it.save('For me', 'me');
    expect(await it.count('u_maya')).toBe(3);
    // Before he has opened the thread: no thing, no number, and nothing over the stream but that there is something to look at.
    expect(await it.count('u_jonas')).toBe(0);
    const said = await heard(it.pages.u_jonas!, first, (all) => all.split('look-again').length === 3);
    expect(new Set(said.map((event) => event.is))).toEqual(new Set(['threads', 'look-again']));
    expect(JSON.stringify(said)).not.toMatch(/mill|For all|For me|tasks\?|knowledge/);
    expect(said.filter((event) => event.is === 'look-again')).toEqual(Array(2).fill({ is: 'look-again', thread: it.thread }));
    // She hears of each thing itself.
    expect((await heard(it.maya, first, (all) => all.includes('For me'))).filter((event) => event.is === 'link')).toHaveLength(3);
    // He opens it: the first answer has nothing, then Deft is asked with his own sign-in.
    const next = one.deps.events.newest(), before = one.deft.calls.length;
    expect(await it.titles('u_jonas')).toEqual([]);
    await heard(it.pages.u_jonas!, next, (all) => all.split('look-again').length === 3);
    expect(await it.titles('u_jonas')).toEqual(['For all', 'Ask the mill']);
    expect(new Set(one.deft.calls.slice(before).filter((call) => call.what === 'task_get' || call.what === 'fetch').map((call) => call.user))).toEqual(new Set(['u_jonas']));
    expect([await it.count('u_jonas'), await it.count('u_maya')]).toEqual([2, 3]);
    expect([(await it.pages.u_jonas!.ask('thread', { params: { id: it.thread } })).body.links, (await it.pages.u_jonas!.ask('panel', { params: { id: it.other } })).body.threads[0].links]).toEqual([2, 2]);
    // The key of the press is hers alone.
    expect([(await it.links('u_jonas')).map((link) => link.key), (await it.links('u_maya')).every((link) => link.key !== null)]).toEqual([[null, null], true]);
  });

  test('is told nothing of a task that Deft keeps from them, and loses one that it keeps from them later', async () => {
    const it = await begin('u_jonas');
    await it.task('Between us');
    Object.assign(one.deft.tasks[0]!, { only: true });
    const first = one.deps.events.newest();
    expect(await it.titles('u_jonas')).toEqual([]);
    await until(() => one.deft.calls.some((call) => call.what === 'task_get' && call.user === 'u_jonas'));
    await it.quietly();
    expect([await it.titles('u_jonas'), await it.count('u_jonas'), one.deps.events.newest()]).toEqual([[], 0, first]);
    expect((await it.pages.u_jonas!.ask('panel', { params: { id: it.other } })).body.tasks).toEqual([]);
    Object.assign(one.deft.tasks[0]!, { only: false });
    one.clock.ahead += 60_000;
    await it.opens('u_jonas', ['Between us']);
    expect(await it.count('u_jonas')).toBe(1);
    Object.assign(one.deft.tasks[0]!, { only: true });
    one.clock.ahead += 60_000;
    await it.opens('u_jonas', []);
    expect([await it.count('u_jonas'), await it.count('u_maya')]).toEqual([0, 1]);
    // To her it is as it was: "not found" to somebody else says nothing about the thing.
    expect((await it.links('u_maya'))[0]!.gone).toBe(false);
  });

  test('hears how a thing stands, for the thread and for the panel of another one, without a word of it on the stream', async () => {
    const it = await begin('u_jonas');
    await it.task('Ask the mill');
    await it.opens('u_jonas', ['Ask the mill']);
    expect((await it.pages.u_jonas!.ask('panel', { params: { id: it.other } })).body.tasks).toMatchObject([{ title: 'Ask the mill', status: 'Backlog' }]);
    Object.assign(one.deft.tasks[0]!, { status: 'in_progress' });
    one.clock.ahead += 60_000;
    const first = one.deps.events.newest();
    await it.links('u_maya');
    expect(JSON.stringify(await heard(it.pages.u_jonas!, first, (all) => all.includes('look-again')))).not.toMatch(/mill|progress/i);
    expect((await it.pages.u_jonas!.ask('panel', { params: { id: it.other } })).body.tasks).toMatchObject([{ status: 'In progress' }]);
  });

  test('a file and an event are never theirs, and neither is a mailbox they are not in', async () => {
    const it = await begin('u_jonas'), hanne = await one.signIn('u_hanne');
    await one.signIn('u_maya', it.maya, 'events');
    await it.maya.ask('makeEvent', { params: { id: it.thread }, in: { key: crypto.randomUUID(), title: 'Review', start: 1, end: 2, place: '' } });
    await it.save('For me', 'me');
    await it.links('u_jonas'); await it.quietly();
    expect([await it.links('u_jonas'), await it.count('u_jonas')]).toEqual([[], 0]);
    expect(one.store.db.prepare('SELECT count(*) FROM link_seen').pluck().get()).toBe(0);
    for (const route of ['links', 'panel', 'notes', 'thread'] as const) expect((await hanne.ask(route, { params: { id: it.thread } })).status, route).toBe(404);
    const own = one.connect('u_jonas', 'jonas@mail.example');
    own.box.deliver({ from: bea, subject: 'For Jonas alone' });
    await one.live(own.id);
    const theirs = one.store.mail(own.id).list({ list: 'all', limit: 1 })[0]!.id;
    expect((await it.maya.ask('panel', { params: { id: it.thread } })).body).toMatchObject({ count: 2 });
    expect((await it.pages.u_jonas!.ask('panel', { params: { id: theirs } })).body).toMatchObject({ count: 3, tasks: [], pages: [], files: [] });
  });

  test('a few at a time: what was not asked yet comes with the next look', async () => {
    const it = await begin('u_jonas');
    for (let i = 0; i < 14; i++) await it.task(`No. ${i}`);
    await it.links('u_jonas');
    await until(async () => await it.count('u_jonas') === 10, 'the first ten did not come');
    await it.quietly();
    expect(await it.count('u_jonas')).toBe(10);
    await it.links('u_jonas');
    await until(async () => (await it.titles('u_jonas')).length === 14, 'the rest did not come');
  });

  test('who was taken out and comes back is asked for anew', async () => {
    const it = await begin('u_jonas');
    await it.task('Ask the mill');
    await it.opens('u_jonas', ['Ask the mill']);
    const list = async () => (await it.maya.ask('access', { params: { id: it.id } })).body.list, set = async (people: object[]) => it.maya.ask('setAccess', { params: { id: it.id }, in: { people, from: await list() } });
    expect((await set([])).status).toBe(200);
    Object.assign(one.deft.tasks[0]!, { only: true });
    await set([{ id: 'u_jonas', may: 'read' }]);
    expect([await it.titles('u_jonas'), await it.count('u_jonas')]).toEqual([[], 0]);
  });
});

test('a guest goes the same way, and never sees a page for the team', async () => {
  const it = await begin('u_gil');
  await it.task('In his project'); await it.task('In another project', { project: 'pr_print' }); await it.task('Given to him', { project: 'pr_print', who: 'u_gil' }); await it.save('For all', 'team');
  expect((await it.links('u_maya')).find((link) => link.title === 'Given to him')).toMatchObject({ seenBy: 'Everyone in Studio, guests of the project, and Gil Sousa' });
  expect(await it.count('u_gil')).toBe(0);
  await it.opens('u_gil', ['Given to him', 'In his project']);
  await it.quietly();
  expect([await it.titles('u_gil'), await it.count('u_gil')]).toEqual([['Given to him', 'In his project'], 2]);
});
