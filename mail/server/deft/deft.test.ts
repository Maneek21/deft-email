/** Tasks, pages, files and events out of mail, through the whole server and a made-up Deft that does what the true one does. */
import { afterEach, describe, expect, onTestFinished, test } from 'vitest';
import { backTo, markOf } from '../../shared/back.ts';
import { rig, until, type Page, type Rig } from '../../test/help/server.ts';
import type { FakeMail } from '../providers/fake/index.ts';
import { DeftAway, DeftSaysNo } from '../auth/deft.ts';
import { Threads, threads } from '../content/apart.ts';
import { PATIENCE } from './make.ts';

let one: Rig;
afterEach(async () => { PATIENCE.ms = 20_000; await one.stop(); });
type It = Awaited<ReturnType<typeof begin>>;
async function begin(as = 'u_maya', mails: FakeMail[] = [{ subject: 'Samples', messageId: 'a@x.example', text: 'Which paper?' }]) {
  one = await rig();
  const page = await one.signIn(as), { box, id } = one.connect(as, `${as}@mail.example`);
  mails.forEach((mail, i) => box.deliver({ at: Date.now() - (mails.length - i) * 60_000, ...mail }));
  await one.live(id);
  const threads = one.store.mail(id).list({ list: 'all', limit: 50 }).map((row) => row.id).reverse(), thread = threads[0]!;
  /** The way back to the mail, with the mark of the press that made it. */
  const back = (key: string, at = thread) => backTo('http://localhost:8790', at, key);
  const task = (more: { key?: string } & Record<string, unknown> = {}, on: Page = page, at = thread) => { const key = more.key ?? crypto.randomUUID(); return on.ask('makeTask', { params: { id: at }, in: { title: 'Ask the mill', text: `Mail: ${back(key, at)}`, project: 'pr_site', who: 'u_maya', due: null, ...more, key } }); };
  const save = (more: object = {}, on: Page = page, at = thread) => on.ask('makePage', { params: { id: at }, in: { key: crypto.randomUUID(), title: 'Samples', text: 'The uncoated one.', audience: 'me', ...more } });
  const links = async (on: Page = page, at = thread) => (await on.ask('links', { params: { id: at } })).body.links;
  /** How many things of a thread somebody is told of in the lists. */
  const count = async (on: Page = page, at = thread) => (await on.ask('threads', { in: { where: 'all' } })).body.threads.find((row: { id: string }) => row.id === at).links;
  return { page, box, id, thread, threads, back, task, save, links, count };
}
const called = (...names: string[]) => one.deft.calls.filter((call) => names.includes(call.what));
const kept = () => one.store.db.prepare('SELECT state FROM links').pluck().all();
/** The answer of the next call of this tool is lost, and then nobody can be reached: this server can not look what became of it. */
function loseAll(tool: string): void {
  const real = one.deps.auth.call;
  one.deps.auth.call = async (...args) => { try { return await real(...args); } catch (error) { if (args[0] && args[1] === tool) { one.deps.auth.call = real; await one.deft.unreachable(); } throw error; } };
  one.deft.behaviour.loseToolAnswer = tool;
}
/** Deft can be reached again, and this server asks it again. */
async function reach(forgets = false): Promise<void> { await one.deft.reachable(); if (forgets) one.deft.forget(); one.clock.ahead += 30_000; }

describe('a task', () => {
  test('goes to Deft with exactly the text that was shown, and the thread has it', async () => {
    const it = await begin(), key = crypto.randomUUID(), back = it.back(key), after = one.deps.events.newest();
    const text = `Bea wrote:\n> <script>alert(1)</script> <a href="https://evil.example">here</a> & "so" &amp; [x](https://evil.example)\n\n\nMail: ${back}`;
    const made = await it.task({ key, text, due: Date.UTC(2026, 11, 28, 12), who: 'u_jonas' });
    expect([made.status, made.body]).toMatchObject([200, { kind: 'task', title: 'Ask the mill', status: 'Backlog', seenBy: 'Everyone in Studio, guests of the project, and Jonas Weber', who: 'Jonas Weber', due: Date.UTC(2026, 11, 28, 12), thread: it.thread, by: 'u_maya', gone: false, from: null, key }]);
    const [task] = one.deft.tasks;
    expect(task).toMatchObject({ title: 'Ask the mill', project_id: 'pr_site', assignee_id: 'u_jonas', due_date: '2026-12-28T00:00:00.000Z' });
    expect(made.body.url).toBe(`${one.deft.url}/tasks?task=${task!.id}`);
    // What Deft shows of it, sign by sign. Nothing out of the mail became a link or a tag, only our own way back did.
    const html = String(task!.description), shown = html.replace(/<br>|<\/p>/g, '\n').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    expect(shown.replace(/\s+/g, ' ').trim()).toBe(text.replace(/\s+/g, ' '));
    expect(html.match(/<a [^>]*>/g)).toEqual([`<a href="${back}">`]);
    expect(await it.links()).toEqual([made.body]);
    expect(await it.count()).toBe(1);
    const stream = await it.page.listen(after), heard = [await stream.next(), await stream.next()].map((said) => said!.event);
    expect(heard).toMatchObject([{ is: 'threads', rows: [{ links: 1 }] }, { is: 'link', link: { id: made.body.id } }]);
    await stream.stop();
  });

  test('has the way back to the mail also when the page did not send it', async () => {
    const it = await begin(), key = crypto.randomUUID();
    await it.task({ key, text: 'Which paper?' });
    expect(one.deft.tasks[0]!.description).toBe(`<p>Which paper?</p><p>Mail: <a href="${it.back(key)}">${it.back(key)}</a></p>`);
  });

  test('needs a project: Deft would choose one by itself', async () => {
    const it = await begin(), answer = await it.task({ project: null });
    expect([answer.status, answer.body.error.code]).toEqual([400, 'not-understood']);
    expect([called('task_create').length, kept()]).toEqual([0, []]);
  });

  test('a no of Deft comes in words, and leaves nothing behind', async () => {
    const it = await begin(), key = crypto.randomUUID();
    expect((await it.task({ key, who: 'u_priya' })).body.error).toMatchObject({ code: 'deft-said-no', text: 'Deft can not give this person the task.', fix: 'Choose somebody else.' });
    expect((await it.task({ key, project: 'pr_dock' })).body.error).toMatchObject({ code: 'deft-said-no', text: 'This project is not in Deft any more.' });
    expect([kept(), await it.count(), one.deft.tasks]).toEqual([[], 0, []]);
    expect((await it.task({ key })).status).toBe(200);
  });
});

describe('one press makes one thing', () => {
  test('the same key makes one, however often it is asked for and also at the same moment', async () => {
    const it = await begin(), key = crypto.randomUUID();
    const all = await Promise.all(Array.from({ length: 5 }, () => it.task({ key })));
    expect(new Set(all.map((answer) => answer.body.id)).size).toBe(1);
    expect((await it.task({ key })).body).toEqual(all[0]!.body);
    expect([one.deft.tasks.length, called('task_create').length, kept()]).toEqual([1, 1, ['made']]);
  });

  test('a key belongs to one person, one thread and one kind', async () => {
    const it = await begin('u_maya', [{ subject: 'Samples' }, { subject: 'Other' }]), jonas = await one.signIn('u_jonas'), key = crypto.randomUUID();
    one.share(it.id, 'u_jonas', 'reply');
    expect((await it.task({ key })).status).toBe(200);
    for (const other of [await it.save({ key }), await it.task({ key }, it.page, it.threads[1]), await it.task({ key }, jonas)]) expect([other.status, other.body.error.code]).toEqual([409, 'other-press']);
    expect([one.deft.tasks.length, one.deft.pages.length]).toEqual([1, 0]);
  });

  test('two wishes with one key at the same moment: one thing, and the second is told that it is the first', async () => {
    const it = await begin(), key = crypto.randomUUID(), [a, b] = await Promise.all([it.task({ key }), it.task({ key, title: 'Another title' })]);
    expect([a!.body.earlier, b!.body.earlier, b!.body.title]).toEqual([undefined, true, 'Ask the mill']);
    expect(one.deft.tasks.length).toBe(1);
  });

  test('when the answer is lost, Deft is looked through before anything is asked again', async () => {
    const it = await begin();
    one.deft.behaviour.loseToolAnswer = 'task_create';
    const made = await it.task();
    expect(made.body).toMatchObject({ ref: one.deft.tasks[0]!.id, status: 'Backlog' });
    expect(called('task_create', 'task_query', 'task_get').map((call) => call.what)).toEqual(['task_create', 'task_query', 'task_get']);
    // The question never arrived: nothing is there, so it is asked once more, with the same key.
    one.deft.behaviour.loseToolCall = 'task_create';
    expect((await it.task({ title: 'Another' })).status).toBe(200);
    expect(one.deft.tasks.map((task) => task.title)).toEqual(['Ask the mill', 'Another']);
    expect(called('task_create')).toHaveLength(3);
    expect(called('task_create')[1]!.args).toEqual(called('task_create')[2]!.args);
  });

  test('it is found by the mark of the press, and by nothing else', async () => {
    const it = await begin(), first = (await it.task()).body, key = crypto.randomUUID();
    // The same words from another press are another task.
    one.deft.behaviour.loseToolCall = 'task_create';
    expect((await it.task()).body.ref).not.toBe(first.ref);
    // Somebody has given it another title and another day before it was looked for. It is still this one.
    loseAll('task_create');
    expect((await it.task({ key })).body.error.code).toBe('not-known');
    Object.assign(one.deft.tasks[2]!, { title: 'Call the mill', assignee_id: 'u_jonas', assignee_name: 'Jonas Weber' });
    await reach(true);
    expect((await it.task({ key })).body).toMatchObject({ ref: one.deft.tasks[2]!.id, title: 'Call the mill', who: 'Jonas Weber' });
    expect(one.deft.tasks.length).toBe(3);
    expect(String(one.deft.tasks[2]!.description)).toContain(`press=${markOf(key)}`);
  });

  test('another wish with the key of one that was lost: what is there is the answer, and it says so', async () => {
    const it = await begin(), key = crypto.randomUUID();
    loseAll('wiki_upsert');
    expect((await it.save({ key, audience: 'team' })).body.error.code).toBe('not-known');
    await reach(true);
    const answer = (await it.save({ key, audience: 'me', title: 'For me' })).body;
    // Who sees it is what Deft got, not what is wished now.
    expect(answer).toMatchObject({ earlier: true, title: 'Samples', seenBy: 'Everyone in Studio, but no guests' });
    expect([one.deft.pages.map((page) => page.scope), called('wiki_upsert').length]).toEqual([['org'], 1]);
    expect((await it.links())[0].earlier).toBeUndefined();
  });

  test('another wish, and nothing is there: it goes with a key and an address of its own, and everything about it is written down anew', async () => {
    const it = await begin(), key = crypto.randomUUID(), row = () => one.store.db.prepare('SELECT l.title, l.seen_by, x.private FROM links l JOIN link_state x ON x.link = l.id').get();
    one.deft.behaviour.loseToolCall = 'wiki_upsert';
    const real = one.deps.auth.call;
    one.deps.auth.call = async (...args) => { try { return await real(...args); } catch (error) { one.deps.auth.call = real; await one.deft.unreachable(); throw error; } };
    expect((await it.save({ key, audience: 'team' })).body.error.code).toBe('not-known');
    expect(row()).toEqual({ title: 'Samples', seen_by: 'Everyone in Studio, but no guests', private: 0 });
    await reach();
    // Deft may still be at work on the first wish: nothing can be seen of it, and with another key it would make a second page.
    expect((await it.save({ key, title: 'For me' })).body.error).toMatchObject({ code: 'not-known', fix: 'Wait two minutes, then try again.' });
    expect(called('wiki_upsert')).toHaveLength(1);
    one.clock.ahead += 2 * 60_000;
    const made = (await it.save({ key, title: 'For me' })).body, [first, second] = called('wiki_upsert').map((call) => call.args!);
    expect(made).toMatchObject({ title: 'For me', seenBy: 'Only you' });
    expect(made.earlier).toBeUndefined();
    expect(row()).toEqual({ title: 'For me', seen_by: 'Only you', private: 1 });
    expect([first!.idempotency_key, second!.idempotency_key === key, first!.slug === second!.slug]).toEqual([key, false, false]);
    for (const args of [first, second]) expect(args!.slug).toMatch(/^mail-[0-9a-f]{32}$/);
    expect(one.deft.pages.map((page) => [page.title, page.scope])).toEqual([['For me', 'user']]);
    // The same again finds it.
    expect((await it.save({ key, title: 'For me' })).body).toEqual(made);
  });

  test('while Deft is still at work on it, the same wish is told to wait and is not made twice', async () => {
    const it = await begin(), key = crypto.randomUUID();
    one.deft.behaviour.stillAtWork = 'task_create';
    const first = await it.task({ key });
    expect([first.status, first.body.error.code]).toEqual([503, 'not-known']);
    one.deft.finish();
    expect((await it.task({ key })).body).toMatchObject({ ref: one.deft.tasks[0]!.id });
    expect(one.deft.tasks.length).toBe(1);
  });

  test('when more tasks were made since than can be looked through, nobody can say, and nothing is asked again', async () => {
    const it = await begin(), key = crypto.randomUUID();
    loseAll('task_create');
    await it.task({ key });
    const [mine] = one.deft.tasks.splice(0), others = Array.from({ length: 100 }, (_, i) => ({ ...mine, id: `t_${i}`, number: i + 2, title: 'Ask the mill', description: '<p>Another one</p>', created_at: new Date(one.now()).toISOString() }));
    one.deft.tasks.push(mine!, ...others);
    await reach(true);
    const answer = await it.task({ key });
    expect([answer.status, answer.body.error]).toEqual([409, { code: 'cannot-find', text: 'So much was made in Deft since that nobody can say whether this is there.', fix: 'Look there. If it is missing, make it anew.' }]);
    expect([one.deft.tasks.length, kept()]).toEqual([101, ['asked']]);
    // The person has looked, and makes it anew: that is another press.
    expect((await it.task({ title: 'Made anew' })).status).toBe(200);
    expect(one.deft.tasks.pop()!.title).toBe('Made anew');
    // Older ones than the press can not be it, so the look ends there.
    for (const task of others.slice(0, 98)) Object.assign(task, { created_at: '2026-01-05T09:00:00.000Z' });
    one.deft.tasks.splice(0, 1);
    expect((await it.task({ key })).status).toBe(200);
    expect(one.deft.tasks.length).toBe(101);
  });

  test('Deft’s search for tasks fails without a word, so an empty answer of it is not believed', async () => {
    const it = await begin(), key = crypto.randomUUID();
    one.deft.behaviour.searchLosesTasks = true;
    loseAll('task_create');
    await it.task({ key });
    await reach(true);
    expect((await it.task({ key })).body.ref).toBe(one.deft.tasks[0]!.id);
    expect(one.deft.tasks.length).toBe(1);
  });
});

describe('when Deft does not do as it should', () => {
  test('signed out: the person signs in again, and the same press goes on', async () => {
    const it = await begin(), key = crypto.randomUUID();
    one.deft.disconnect('u_maya');
    expect((await it.task({ key })).body.error.code).toBe('sign-in-again');
    expect(one.deft.tasks).toEqual([]);
    await one.signIn('u_maya', it.page);
    expect((await it.task({ key })).status).toBe(200);
    expect(one.deft.tasks.length).toBe(1);
  });

  test('a person who was removed makes nothing any more and reads nothing', async () => {
    const it = await begin();
    await it.task();
    one.deft.remove('u_maya');
    // Whether Deft says that the person is out, or that their sign-in has ended: either way the door is shut.
    const shut = ['refused', 'sign-in-again', 'sign-in'];
    expect(shut).toContain((await it.task()).body.error?.code);
    for (const route of ['links', 'panel', 'notes'] as const) expect(shut, route).toContain((await it.page.ask(route, { params: { id: it.thread } })).body.error?.code);
    expect(one.deft.tasks.length).toBe(1);
  });

  test('unreachable: it says so, nothing is lost, and the same press works later', async () => {
    const it = await begin(), key = crypto.randomUUID();
    await one.deft.unreachable();
    const answer = await it.task({ key });
    expect([answer.status, answer.body.error.code]).toEqual([503, 'deft-away']);
    expect((await it.links())).toEqual([]);
    expect((await it.page.ask('panel', { params: { id: it.thread } })).status).toBe(200);
    await one.deft.reachable();
    one.clock.ahead += 30_000;
    expect((await it.task({ key })).status).toBe(200);
    expect(one.deft.tasks.length).toBe(1);
  });

  test('slow: the page does not wait for ever, the work goes on, and the same key finds it', async () => {
    const it = await begin(), key = crypto.randomUUID();
    PATIENCE.ms = 100;
    one.deft.behaviour.slowMs = 400;
    expect((await it.task({ key })).body.error).toMatchObject({ code: 'not-known', text: 'Deft did not answer, so nobody knows yet whether this was saved.' });
    const at = performance.now();
    expect((await it.links())).toEqual([]);
    expect(performance.now() - at).toBeLessThan(100);
    const link = await until(async () => (await it.links())[0], 'the task was not made');
    expect((await it.task({ key })).body).toEqual(link);
    expect([one.deft.tasks.length, called('task_create').length]).toEqual([1, 1]);
  });

  test('the answer is lost, Deft goes away and forgets, and this server starts again: still one task', async () => {
    const it = await begin(), key = crypto.randomUUID();
    loseAll('task_create');
    const lost = await it.task({ key });
    expect([lost.status, lost.body.error.code]).toEqual([503, 'not-known']);
    expect([one.deft.tasks.length, kept(), await it.links()]).toEqual([1, ['asked'], []]);
    await one.restart();
    await reach(true);
    one.clock.ahead += 60_000;
    const page = one.page(it.page.session);
    page.server = it.page.server;
    // Opening the thread is enough to find it.
    const link = await until(async () => (await it.links(page))[0], 'it was not found');
    expect(link).toMatchObject({ ref: one.deft.tasks[0]!.id, key });
    expect((await it.task({ key }, page)).body).toEqual(link);
    expect([one.deft.tasks.length, called('task_create').length]).toEqual([1, 1]);
  });

  // 401 is asked once more with a new token each time.
  test.each([[401, 4], [403, 2], [500, 2], [502, 2]] as const)('turned away at the door with %i: that is no answer of the tool, so the wish stays open', async (status, times) => {
    const it = await begin(), key = crypto.randomUUID();
    one.deft.behaviour.door = { tool: 'task_create', status, times };
    expect([(await it.task({ key })).body.error.code, kept(), one.deft.tasks]).toEqual(['not-known', ['asked'], []]);
    one.clock.ahead += 60_000;
    expect((await it.task({ key })).status).toBe(200);
    expect([one.deft.tasks.length, new Set(called('task_create').map((call) => call.args!.idempotency_key)).size]).toEqual([1, 1]);
    // And when it was done before the door was shut, it is found.
    one.deft.behaviour.door = { tool: 'task_create', status, done: true };
    expect((await it.task()).body).toMatchObject({ ref: one.deft.tasks[1]!.id });
    expect(one.deft.tasks.length).toBe(2);
  });

  test('a tool that broke after its work says no, but that is not a no', async () => {
    const it = await begin();
    one.deft.behaviour.throwsAfter = 'task_create';
    expect((await it.task()).body).toMatchObject({ ref: one.deft.tasks[0]!.id });
    expect(one.deft.tasks.length).toBe(1);
  });

  test('who may read the mail and is signed in is asked again right before each call that writes', async () => {
    const it = await begin('u_maya', [withFile()]), jonas = await one.signIn('u_jonas'), { messages } = (await it.page.ask('thread', { params: { id: it.thread } })).body;
    await one.signIn('u_jonas', jonas, 'files'); await one.signIn('u_jonas', jonas, 'events');
    const asks = {
      task_create: () => it.task({ who: null }, jonas), wiki_upsert: () => it.save({}, jonas), calendar_event_create: () => jonas.ask('makeEvent', { params: { id: it.thread }, in: { key: crypto.randomUUID(), title: 'x', start: 1, end: 2, place: '' } }),
      document_create: () => jonas.ask('keepFile', { params: { id: it.thread }, in: { key: crypto.randomUUID(), message: messages[0].id, file: messages[0].files[0].id } }), drive_upload_prepare: undefined, upload: undefined, drive_upload_finalize: undefined,
    } as Record<string, (() => ReturnType<Page['ask']>) | undefined>, made = () => [one.deft.tasks, one.deft.pages, one.deft.events, one.deft.files].map((all) => all.length);
    // Each time the mailbox is taken from him while the token for this very call is made new, which is the last wait before it.
    for (const tool of Object.keys(asks)) {
      one.share(it.id, 'u_jonas', 'read');
      one.deft.expireAccess('u_jonas');
      one.clock.ahead += 60 * 60_000;
      const calls = called(tool).length, wait = tool === 'upload' ? 'drive_upload_prepare' : tool === 'drive_upload_finalize' ? 'upload' : tool === 'drive_upload_prepare' ? 'document_get' : 'refresh', { call, upload } = one.deps.auth;
      const out = () => { one.store.db.prepare('DELETE FROM access WHERE mailbox = ?').run(it.id); };
      one.deft.behaviour.meanwhile = (what) => { if (what === wait) { one.deft.behaviour.meanwhile = null; out(); } };
      if (wait === 'upload') one.deps.auth.upload = async (...args) => { await upload(...args); out(); };
      const answer = await (asks[tool] ?? asks.document_create!)();
      Object.assign(one.deps.auth, { call, upload });
      one.deft.behaviour.meanwhile = null;
      expect([tool, answer.status, called(tool).length]).toEqual([tool, 404, calls]);
      expect(made()).toEqual([0, 0, 0, 0]);
    }
    // And the same for somebody who signs out.
    one.share(it.id, 'u_jonas', 'read');
    one.deft.expireAccess('u_jonas');
    one.clock.ahead += 60 * 60_000;
    one.deft.behaviour.meanwhile = async (what) => { if (what === 'refresh') { one.deft.behaviour.meanwhile = null; await jonas.ask('signOut'); } };
    expect((await it.task({ who: null }, jonas)).status).toBe(401);
    expect([made(), kept()]).toEqual([[0, 0, 0, 0], []]);
  });
});

describe('a page', () => {
  test('says every time who reads it, and has an address of its own', async () => {
    const it = await begin();
    const mine = (await it.save()).body, all = (await it.save({ audience: 'team' })).body;
    expect([mine, all]).toMatchObject([{ kind: 'page', title: 'Samples', seenBy: 'Only you' }, { seenBy: 'Everyone in Studio, but no guests' }]);
    expect(one.deft.pages.map((page) => page.scope)).toEqual(['user', 'org']);
    for (const { args } of called('wiki_upsert')) { expect(['user', 'org']).toContain(args!.scope); expect(args!.slug).toMatch(/^mail-[0-9a-f]{32}$/); }
    expect(mine.url).toBe(`${one.deft.url}/knowledge?slug=${mine.ref}`);
    expect(one.deft.pages.map((page) => page.slug)).toEqual([mine.ref, all.ref]);
  });

  test('never writes over a page that is there: not one with the same title, not one of its own thread', async () => {
    const it = await begin(), { call } = one.deps.auth;
    await one.signIn('u_jonas');
    await call(one.person('u_jonas'), 'wiki_upsert', { title: 'Samples', content: 'What Jonas wrote.', scope: 'org' });
    await call(one.person('u_maya'), 'wiki_upsert', { title: 'Samples', content: 'What Maya wrote.', scope: 'user' });
    // This is what Deft does when it gets no address: the reason for all this.
    await call(one.person('u_maya'), 'wiki_upsert', { title: 'samples', content: 'Over it.', scope: 'user' });
    expect(one.deft.pages[1]).toMatchObject({ content: 'Over it.', version: 2 });
    const before = structuredClone(one.deft.pages);
    for (const audience of ['me', 'team']) for (const text of ['First.', 'Second.']) expect((await it.save({ audience, text })).status).toBe(200);
    expect(one.deft.pages.slice(0, 2)).toEqual(before);
    expect(one.deft.pages.slice(2).map((page) => [page.scope, page.content.split('\n')[0], page.version])).toEqual([['user', 'First.', 1], ['user', 'Second.', 1], ['org', 'First.', 1], ['org', 'Second.', 1]]);
  });

  test('when the answer was lost and somebody has changed the page since, the second try does not touch it', async () => {
    const it = await begin(), key = crypto.randomUUID();
    loseAll('wiki_upsert');
    expect((await it.save({ key, audience: 'team' })).body.error.code).toBe('not-known');
    await reach(true);
    Object.assign(one.deft.pages[0]!, { title: 'Our papers', content: 'Better words.' });
    expect((await it.save({ key, audience: 'team' })).body).toMatchObject({ title: 'Our papers', ref: one.deft.pages[0]!.slug });
    expect([one.deft.pages.length, one.deft.pages[0]!.content, called('wiki_upsert').length]).toEqual([1, 'Better words.', 1]);
  });

  test('a guest saves for themselves only, and a lost answer is found for them too', async () => {
    const it = await begin('u_gil');
    expect((await it.page.ask('places')).body.pages).toEqual([{ audience: 'me', seenBy: 'Only you' }]);
    expect((await it.save({ audience: 'team' })).body.error.code).toBe('not-allowed');
    expect(called('wiki_upsert').length).toBe(0);
    // Deft tells a guest who asks twice only that it is done.
    const key = crypto.randomUUID(), made = await one.deps.auth.call(one.person('u_gil'), 'task_create', { title: 'Ask the mill', project_id: 'pr_site', description: `Mail: ${it.back(key)}`, idempotency_key: key }) as { id: string };
    expect((await it.task({ key, who: null })).body).toMatchObject({ ref: made.id });
    expect(one.deft.tasks.length).toBe(1);
    // And when it is not to be seen, nobody knows more than that.
    one.deft.tasks.splice(0);
    const other = await it.task({ key: await (async () => { const next = crypto.randomUUID(); await one.deps.auth.call(one.person('u_gil'), 'task_create', { title: 'x', project_id: 'pr_site', idempotency_key: next }); one.deft.tasks.splice(0); return next; })(), who: null });
    expect(other.body.error).toMatchObject({ code: 'cannot-find', text: 'Deft says that this is done, but does not show it.' });
  });

  test('its words are plain words, and only the way back is a link', async () => {
    const it = await begin(), key = crypto.randomUUID(), text = '# Big\n**bold** [here](https://evil.example/x) <b>b</b> &amp;\n- one\n1. two\n\n    [[deft:person:u_hanne]]\nwww.evil.example or bea@lanternbooks.example or https://evil.example/[[deft:person:u_hanne]]';
    await it.save({ key, title: 'About [[deft:person:u_hanne]]', text: `${text}\n\nMail: ${it.back(key)}` });
    const [page] = one.deft.pages;
    expect(page!.title).toBe('About [ [deft:person:u_hanne]]');
    expect(page!.content.split('\n')).toEqual(['\\# Big\\', '\\*\\*bold\\*\\* \\[here\\](`https://evil.example/x)` &lt;b>b&lt;/b> &amp;amp;\\', '\\- one\\', '1\\. two', '', '\u00a0\u00a0\u00a0\u00a0\\[\\[deft:person:u\\_hanne\\]\\]\\', '`www.evil.example` or `bea@lanternbooks.example` or `https://evil.example/`\\[\\[deft:person:u\\_hanne\\]\\]', '', `Mail: <${it.back(key)}>`]);
  });
});

const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 256))]);
const withFile = (messageId = 'f@x.example'): FakeMail => ({ raw: Buffer.from([`Message-ID: <${messageId}>`, 'From: Oscar Lind <oscar@harbourprint.example>', 'To: maya@studio.example', 'Subject: Proof of the cover', 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="b"', '',
  '--b', 'Content-Type: text/plain', '', 'Here it is.', '--b', 'Content-Type: application/pdf; name="Proof v4.pdf"', 'Content-Disposition: attachment; filename="Proof v4.pdf"', 'Content-Transfer-Encoding: base64', '', pdf.toString('base64').replace(/.{76}/g, '$&\r\n'), '--b--', ''].join('\r\n')) });
describe('a file', () => {
  const fileIn = async (it: It) => { const { messages } = (await it.page.ask('thread', { params: { id: it.thread } })).body; return { message: messages[0].id, file: messages[0].files[0].id }; };

  test('waits for the permission, then lies in the person’s own drive, byte for byte', async () => {
    const it = await begin('u_maya', [withFile(), { subject: 'Other' }]), what = await fileIn(it), keep = (key: string = crypto.randomUUID(), at = it.thread) => it.page.ask('keepFile', { params: { id: at }, in: { key, ...what } });
    expect((await it.page.ask('places')).body).toMatchObject({ filesAsk: true, eventsAsk: true });
    expect((await keep()).body.error.code).toBe('needs-files');
    expect([kept(), called('drive_list', 'drive_upload_prepare').length]).toEqual([[], 0]);
    await one.signIn('u_maya', it.page, 'files');
    expect((await it.page.ask('places')).body).toMatchObject({ filesAsk: false, eventsAsk: true });
    const made = (await keep()).body;
    expect(made).toMatchObject({ kind: 'file', title: 'Proof v4.pdf', seenBy: 'You, and people you share your drive with', url: `${one.deft.url}/f/${one.deft.files[0]!.id}` });
    expect(one.deft.files.map((file) => [file.name, file.user, Buffer.from(file.bytes).equals(pdf)])).toEqual([['Proof v4.pdf', 'u_maya', true]]);
    // Deft makes her drive with a first page, and that page says why it is there. It is made once.
    await keep();
    expect(one.deft.documents.map((page) => page.title)).toEqual(['Files from mail']);
    expect((await keep(crypto.randomUUID(), it.threads[1]!)).status).toBe(404);
  });

  test('out of a mail that never ends is not saved, and the server answers meanwhile', async () => {
    const mail = withFile(), it = await begin('u_maya', [{ raw: Buffer.from(Buffer.from(mail.raw!).toString('latin1').replace('Here it is.', 'This never ends'), 'latin1') }]), what = await fileIn(it), was = threads.own;
    await one.signIn('u_maya', it.page, 'files');
    onTestFinished(() => { threads.own = was; });
    threads.own = new Threads({ file: new URL('../content/test/never.ts', import.meta.url), job: 'test', ms: 700 });
    let open = true;
    const asked = it.page.ask('keepFile', { params: { id: it.thread }, in: { key: crypto.randomUUID(), ...what } }).finally(() => { open = false; }), took: number[] = [];
    while (open) { const from = performance.now(); await it.page.ask('me'); took.push(performance.now() - from); await new Promise((go) => { setTimeout(go, 10); }); }
    expect(await asked).toMatchObject({ status: 409, body: { error: { code: 'cannot-read', text: 'This mail could not be read.' } } });
    expect(Math.max(...took)).toBeLessThan(500);
    expect([one.deft.files, (await it.page.ask('links', { params: { id: it.thread } })).body.links]).toEqual([[], []]);
  });

  test.each(['drive_upload_prepare', 'upload', 'drive_upload_finalize'])('one file, when the answer to %s was lost', async (step) => {
    const it = await begin('u_maya', [withFile()]), what = await fileIn(it);
    await one.signIn('u_maya', it.page, 'files');
    one.deft.behaviour.loseToolAnswer = step;
    const made = await it.page.ask('keepFile', { params: { id: it.thread }, in: { key: crypto.randomUUID(), ...what } });
    expect(made.body).toMatchObject({ ref: one.deft.files[0]!.id });
    expect(one.deft.files.length).toBe(1);
  });

  test('never lands in the drive of a colleague, though Deft lists it as if it were hers', async () => {
    const it = await begin('u_maya', [withFile()]), what = await fileIn(it), keep = () => it.page.ask('keepFile', { params: { id: it.thread }, in: { key: crypto.randomUUID(), ...what } });
    one.deft.shared.push({ of: 'u_jonas', to: 'u_maya', role: 'full' });
    await one.signIn('u_maya', it.page, 'files');
    expect((await keep()).status).toBe(200);
    // The page that showed which drive is hers can go. The drive is known by then.
    one.deft.trash(String(one.deft.documents[0]!.id));
    expect((await keep()).status).toBe(200);
    expect([one.deft.files.map((file) => file.drive), one.deft.documents.length]).toEqual([['dr_u_maya', 'dr_u_maya'], 1]);
    // Known no more, as after a restore: a new page shows it again.
    one.store.db.prepare('DELETE FROM deft_drives').run();
    expect((await keep()).status).toBe(200);
    expect([one.deft.files.map((file) => file.drive), one.deft.documents.length]).toEqual([['dr_u_maya', 'dr_u_maya', 'dr_u_maya'], 2]);
  });

  test('a drive is used only when Deft calls it personal and gives every right in it', async () => {
    const it = await begin('u_maya', [withFile()]), what = await fileIn(it), keep = () => it.page.ask('keepFile', { params: { id: it.thread }, in: { key: crypto.randomUUID(), ...what } });
    await one.signIn('u_maya', it.page, 'files');
    for (const is of [{ kind: 'team', role: 'full' }, { kind: 'personal', role: 'edit' }]) {
      one.deft.drivesAre.set('u_maya', is);
      expect((await keep()).body.error).toMatchObject({ code: 'no-drive' });
    }
    expect([one.deft.files, kept()]).toEqual([[], []]);
    one.deft.drivesAre.clear();
    expect((await keep()).status).toBe(200);
  });

  test('when Deft only says that the first page was made before, it is asked once more, with another key', async () => {
    const it = await begin('u_gil', [withFile()]), what = await fileIn(it), keep = () => it.page.ask('keepFile', { params: { id: it.thread }, in: { key: crypto.randomUUID(), ...what } });
    await one.signIn('u_gil', it.page, 'files');
    expect((await keep()).status).toBe(200);
    // A guest gets no more than "already completed" for a key that was used.
    one.store.db.prepare('DELETE FROM deft_drives').run();
    expect((await keep()).status).toBe(200);
    expect([called('document_create').map((call) => call.args!.idempotency_key).length, one.deft.documents.length, one.deft.files.length]).toEqual([3, 2, 2]);
  });

  test('when nobody can say whether it is there, it stays so until the person presses anew', async () => {
    const it = await begin('u_maya', [withFile()]), what = await fileIn(it), key = crypto.randomUUID(), real = one.deps.auth.call, keep = (more: object = {}, on = it.page) => on.ask('keepFile', { params: { id: it.thread }, in: { key, ...what, ...more } });
    await one.signIn('u_maya', it.page, 'files');
    one.deps.auth.call = async (...args) => { try { return await real(...args); } catch (error) { one.deps.auth.call = real; one.deft.forget(); throw error; } };
    one.deft.behaviour.loseToolAnswer = 'drive_upload_finalize';
    const open = { code: 'not-known', text: 'Nobody can say whether this is in Deft already.', fix: 'Look in your drive. If it is missing, save it once more.' };
    // The same key says the same as often as it comes, also when it says that it is sure: that word is for a new press.
    for (const more of [{}, {}, { sure: true }]) { const answer = await keep(more); expect([answer.status, answer.body.error]).toEqual([409, open]); }
    // Another press for the same file takes the open one up, also from a page that was loaded again and after a new start.
    await one.restart();
    const page = one.page(it.page.session);
    page.server = it.page.server;
    expect((await keep({ key: crypto.randomUUID() }, page)).body.error).toEqual(open);
    expect([one.deft.files.length, called('drive_upload_prepare').length, kept()]).toEqual([1, 1, ['asked']]);
    // Opening the thread does not look for it, because that would finish an upload.
    const before = one.deft.calls.length;
    one.clock.ahead += 60_000;
    await it.links(page);
    await new Promise((done) => setTimeout(done, 100));
    expect(one.deft.calls.slice(before)).toEqual([]);
    // The person has looked and presses anew.
    expect((await keep({ key: crypto.randomUUID(), sure: true }, page)).body).toMatchObject({ kind: 'file', from: what });
    expect([one.deft.files.length, kept()]).toEqual([2, ['made']]);
  });

  test('a second press stays written down when the first one, which it joined, comes to nothing', async () => {
    const it = await begin('u_maya', [withFile()]), what = await fileIn(it), keep = (key: string) => it.page.ask('keepFile', { params: { id: it.thread }, in: { key, ...what } }), [first, second, third] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()], real = one.deps.auth.call;
    await one.signIn('u_maya', it.page, 'files');
    let joined = () => {};
    const both = new Promise<void>((done) => { joined = done; });
    one.deps.auth.call = async (...args) => { if (args[1] !== 'drive_upload_prepare') return real(...args); one.deps.auth.call = real; await both; throw new DeftSaysNo(200, 'no', 'The drive is locked'); };
    const before = keep(first);
    await until(() => kept().join() === 'asked');
    const after = keep(second), last = keep(third);
    await until(() => one.store.db.prepare('SELECT count(*) FROM link_presses').pluck().get() === 2);
    joined();
    expect((await before).body.ref).toBeUndefined();
    // Also when this answer is lost: the same press once more gets the file that is there.
    const { ref } = (await after).body;
    expect((await last).body.ref).toBe(ref);
    for (const key of [second, third]) expect((await keep(key)).body.ref).toBe(ref);
    expect([one.deft.files.map((file) => file.id), kept()]).toEqual([[ref], ['made']]);
  });

  test('an open wish is taken up again by the next press, and gives the file that was saved', async () => {
    const it = await begin('u_maya', [withFile()]), what = await fileIn(it), keep = (key: string) => it.page.ask('keepFile', { params: { id: it.thread }, in: { key, ...what } }), first = crypto.randomUUID();
    await one.signIn('u_maya', it.page, 'files');
    loseAll('drive_upload_finalize');
    expect((await keep(first)).body.error.code).toBe('not-known');
    await reach();
    expect((await keep(crypto.randomUUID())).body).toMatchObject({ ref: one.deft.files[0]!.id, key: first, from: what });
    expect([one.deft.files.length, called('upload').length]).toEqual([1, 1]);
  });

  test('a second press that joins an open one is written down with it: when its answer is lost, the same press once more gets the file that is there', async () => {
    const it = await begin('u_maya', [withFile(), { subject: 'Other' }]), what = await fileIn(it), keep = (key: string, more: object = {}) => it.page.ask('keepFile', { params: { id: it.thread }, in: { key, ...what, ...more } }), [first, second] = [crypto.randomUUID(), crypto.randomUUID()];
    await one.signIn('u_maya', it.page, 'files');
    loseAll('drive_upload_finalize');
    expect((await keep(first)).body.error.code).toBe('not-known');
    await reach();
    // The page is closed before the answer comes. The server has done it all the same.
    const line = new AbortController();
    one.deft.behaviour.meanwhile = (what) => { if (what === 'drive_upload_finalize') { one.deft.behaviour.meanwhile = null; line.abort(); } };
    const lost = fetch(`${it.page.base}/api/threads/${encodeURIComponent(it.thread)}/file`, { method: 'POST', signal: line.signal, headers: { Authorization: `Bearer ${it.page.session}`, 'X-Email-Server': it.page.server!, 'Content-Type': 'application/json' }, body: JSON.stringify({ key: second, ...what }) }).catch(() => 'lost');
    expect(await lost).toBe('lost');
    await until(() => kept().join() === 'made');
    for (const key of [second, first, second]) expect((await keep(key)).body).toMatchObject({ ref: one.deft.files[0]!.id, key: first });
    expect([one.deft.files.length, (await it.links()).length]).toEqual([1, 1]);
    // It belongs to this file, like the press it joined.
    expect((await it.task({ key: second })).body.error.code).toBe('other-press');
    expect((await it.task({ key: second }, it.page, it.threads[1])).body.error.code).toBe('other-press');
    // Another press after that is another wish.
    expect((await keep(crypto.randomUUID())).body.ref).toBe(one.deft.files[1]!.id);
  });

  test('a page “Files from mail” that lies in the drive of somebody else by now is passed over: one new page shows the own drive again', async () => {
    const it = await begin('u_maya', [withFile()]), what = await fileIn(it), keep = async () => { const { status, body } = await it.page.ask('keepFile', { params: { id: it.thread }, in: { key: crypto.randomUUID(), ...what } }); return body.error?.code ?? status; }, forget = () => one.store.db.prepare('DELETE FROM deft_drives').run();
    await one.signIn('u_maya', it.page, 'files');
    expect(await keep()).toBe(200);
    one.deft.documents[0]!.drive = 'dr_u_jonas';
    // Known no more, as after a restore.
    for (let i = 0; i < 3; i++) { forget(); expect(await keep()).toBe(200); }
    expect([one.deft.files.map((file) => file.drive), one.deft.documents.length]).toEqual([Array(4).fill('dr_u_maya'), 2]);
    // The second page is deleted, and then the third is moved too.
    one.deft.trash(String(one.deft.documents[1]!.id));
    forget();
    expect([await keep(), one.deft.documents.length]).toEqual([200, 3]);
    one.deft.documents[2]!.drive = 'dr_u_hanne';
    for (let i = 0; i < 2; i++) { forget(); expect(await keep()).toBe(200); }
    expect(one.deft.documents.length).toBe(4);
    // And when Deft gives no drive that is hers, no page is made again and again.
    one.deft.drivesAre.set('u_maya', { kind: 'personal', role: 'edit' });
    for (let i = 0; i < 3; i++) expect(await keep()).toBe('no-drive');
    expect([one.deft.documents.length, new Set(one.deft.files.map((file) => file.drive))]).toEqual([5, new Set(['dr_u_maya'])]);
  });

  test('how it stands is never asked: that would open an upload in Deft', async () => {
    const it = await begin('u_maya', [withFile()]), what = await fileIn(it);
    await one.signIn('u_maya', it.page, 'files');
    await it.page.ask('keepFile', { params: { id: it.thread }, in: { key: crypto.randomUUID(), ...what } });
    const before = one.deft.calls.length;
    one.clock.ahead += 60_000;
    await it.links(); await it.page.ask('panel', { params: { id: it.thread } });
    await new Promise((done) => setTimeout(done, 100));
    expect(one.deft.calls.slice(before)).toEqual([]);
  });
});

test('an event is only the person’s own, leads back to the mail, and is made once', async () => {
  const it = await begin(), start = Date.UTC(2026, 11, 30, 13), make = (more: object = {}) => it.page.ask('makeEvent', { params: { id: it.thread }, in: { key: crypto.randomUUID(), title: 'Review', start, end: start + 3_600_000, place: 'Studio 2', ...more } }), key = crypto.randomUUID();
  expect((await make()).body.error.code).toBe('needs-events');
  await one.signIn('u_maya', it.page, 'events');
  expect((await make({ end: start })).body.error.code).toBe('no-time');
  loseAll('calendar_event_create');
  expect((await make({ key })).body.error.code).toBe('not-known');
  // She gives it another title and another hour in Deft. It is found by its way back.
  Object.assign(one.deft.events[0]!, { title: 'Review of the cover' });
  await reach(true);
  const made = (await make({ key })).body;
  expect(made).toMatchObject({ kind: 'event', title: 'Review of the cover', seenBy: 'Only you', due: start, url: `${one.deft.url}/calendar?event=${one.deft.events[0]!.id}` });
  expect(one.deft.events).toMatchObject([{ body: `Mail: ${it.back(key)}`, metadata: { location: 'Studio 2', start: '2026-12-30T13:00:00.000Z', end: '2026-12-30T14:00:00.000Z' } }]);
  // The same meeting twice, on purpose: the first is not taken for the second.
  one.deft.behaviour.loseToolCall = 'calendar_event_create';
  expect((await make()).body.ref).toBe(one.deft.events[1]!.id);
  // Deft's search broke: then nobody can say, and nothing is asked again. It broke for a moment only, and the same press finds it after that.
  const open = crypto.randomUUID();
  loseAll('calendar_event_create');
  await make({ key: open });
  await reach();
  one.deft.behaviour.throwsAfter = 'search';
  expect((await make({ key: open })).body.error).toMatchObject({ code: 'not-known', text: 'Nobody can say whether this is in Deft already.' });
  expect(one.deft.events.length).toBe(3);
  expect((await make({ key: open })).body.ref).toBe(one.deft.events[2]!.id);
  expect(one.deft.events.length).toBe(3);
});

describe('how things stand', () => {
  const reads = () => called('task_get', 'fetch').length;
  test('is asked when the thread is opened, at most once a minute, and never waited for', async () => {
    const it = await begin(), task = (await it.task()).body, page = (await it.save()).body, stream = await it.page.listen(one.deps.events.newest());
    Object.assign(one.deft.tasks[0]!, { status: 'in_progress', title: 'Ask the mill again', assignee_name: 'Jonas Weber', due_date: '2026-12-31T00:00:00.000Z' });
    await it.links();
    await new Promise((done) => setTimeout(done, 100));
    expect(reads()).toBe(0);
    one.clock.ahead += 60_000;
    one.deft.behaviour.slowMs = 1000;
    const at = performance.now();
    expect(await it.links()).toMatchObject([{ id: page.id }, { id: task.id, status: 'Backlog' }]);
    await it.links(); await it.page.ask('panel', { params: { id: it.thread } });
    // Before Deft has answered at all, also on a computer with much else to do.
    expect(performance.now() - at).toBeLessThan(900);
    expect((await stream.next())!.event).toMatchObject({ is: 'link', link: { id: task.id, title: 'Ask the mill again', status: 'In progress', who: 'Jonas Weber', due: Date.UTC(2026, 11, 31, 12) } });
    await until(() => reads() === 2);
    one.deft.behaviour.slowMs = 0;
    // Less than a minute, with what this test has taken so far.
    one.clock.ahead += 40_000;
    await it.links();
    await new Promise((done) => setTimeout(done, 400));
    expect(reads()).toBe(2);
    expect(stream.heard).toEqual([]);
    await stream.stop();
  });

  test('a thing that was deleted says so in a field of its own, also after a new start, and comes back when Deft has it again', async () => {
    const it = await begin();
    await one.signIn('u_maya', it.page, 'events');
    await it.task(); await it.save();
    await it.page.ask('makeEvent', { params: { id: it.thread }, in: { key: crypto.randomUUID(), title: 'Review', start: 1, end: 2, place: '' } });
    const states = async (on = it.page) => (await it.links(on)).map((link: { kind: string; status: string; gone: boolean }) => `${link.kind} ${link.status} ${link.gone}`).sort();
    const all = await it.links();
    for (const link of all) one.deft.trash(link.ref);
    one.clock.ahead += 60_000;
    await it.links();
    const gone = ['event null true', 'page null true', 'task Backlog true'];
    await until(async () => (await states()).join() === gone.join(), 'it does not say that they are gone');
    expect((await it.page.ask('panel', { params: { id: it.thread } })).body).toMatchObject({ tasks: [], pages: [], files: [] });
    await one.restart();
    const page = one.page(it.page.session);
    expect(await states(page)).toEqual(gone);
    for (const link of all) one.deft.trash(link.ref, true);
    one.clock.ahead += 60_000;
    await it.links(page);
    await until(async () => (await states(page)).join() === 'event null false,page null false,task Backlog false', 'it did not come back');
  });

  test('each is asked by itself: one that fails does not stop the others, but Deft being away does', async () => {
    const it = await begin(), titles = ['One', 'Two', 'Three'];
    for (const title of titles) await it.task({ title });
    for (const task of one.deft.tasks) task.status = 'done';
    one.clock.ahead += 60_000;
    // The first one that is asked breaks.
    one.deft.behaviour.door = { tool: 'task_get', status: 403 };
    await it.links();
    await until(() => reads() === 3);
    await until(async () => (await it.links()).filter((link: { status: string }) => link.status === 'Done').length === 2, 'the others were not asked');
    one.clock.ahead += 60_000;
    one.deft.behaviour.door = { tool: 'task_get', status: 502 };
    await it.links();
    await new Promise((done) => setTimeout(done, 150));
    expect(reads()).toBe(4);
  });

  test('at most ten in one look, and at most thirty in a minute', async () => {
    const it = await begin();
    for (let i = 0; i < 45; i++) await it.task({ title: `No. ${i}` });
    one.clock.ahead += 60_000;
    const looks: number[] = [];
    // A busy machine takes longer than the moment in which a look too many would show.
    for (const most of [10, 20, 30, 30, 30]) { await it.links(); await until(() => reads() >= most, 'it did not look'); await new Promise((done) => setTimeout(done, 150)); looks.push(reads()); }
    expect(looks).toEqual([10, 20, 30, 30, 30]);
    // While that is used up, nothing that somebody waits for has to wait.
    expect((await it.task({ title: 'Now' })).status).toBe(200);
    one.clock.ahead += 60_000;
    await it.links();
    await until(() => reads() === 40, 'it did not go on');
  });

  test('when Deft gives no answer, what is known stays as it is', async () => {
    const it = await begin(), task = (await it.task()).body;
    one.clock.ahead += 60_000;
    one.deft.behaviour.status = 503;
    expect(await it.links()).toEqual([task]);
    await new Promise((done) => setTimeout(done, 100));
    expect(await it.links()).toEqual([task]);
    expect(one.lines.filter((line) => line.includes('failed'))).toEqual([]);
  });
});

describe('what stands beside a thread', () => {
  const bea = { name: 'Bea Oduya', email: 'Bea@lanternbooks.example' }, ines = { name: 'Ines Duarte', email: 'ines@northwind.example' }, jonas = { name: 'Jonas Weber', email: 'jonas@studio.example' };
  test('who it is by the mail with them, their other threads, and the open work', async () => {
    const day = 86_400_000, now = Date.now();
    const it = await begin('u_maya', [
      { from: bea, subject: 'Samples', messageId: 'a@x.example', at: now - 90 * day }, { place: 'sent', to: [bea], subject: 'Re: Samples', answers: ['a@x.example'], messageId: 'b@x.example', at: now - 89 * day }, { from: jonas, cc: [bea], subject: 'Re: Samples', answers: ['a@x.example'], at: now - 88 * day },
      { from: bea, subject: 'The fair', at: now - 10 * day }, { from: bea, subject: 'Win a car', place: 'spam', at: now - 5 * day }, { from: ines, subject: 'Labels', at: now - day }, { place: 'sent', to: [ines], subject: 'Nobody answered', at: now - 2 * day },
    ]);
    const byName = (subject: string) => it.threads.find((id) => one.store.mail(it.id).row(id)!.subject === subject)!, panel = async (id: string) => (await it.page.ask('panel', { params: { id } })).body;
    const [samples, fair, labels, alone] = ['Samples', 'The fair', 'Labels', 'Nobody answered'].map(byName) as [string, string, string, string];
    const open = (await it.task({ title: 'Open one' }, it.page, fair)).body, done = (await it.task({ title: 'Done one' }, it.page, fair)).body, saved = (await it.save({}, it.page, fair)).body;
    await it.task({ title: 'For Ines' }, it.page, labels);
    one.store.db.prepare("UPDATE links SET status = 'Done' WHERE id = ?").run(done.id);
    const beside = await panel(samples);
    expect(beside).toMatchObject({ address: bea, team: null, count: 3, firstAt: now - 90 * day, lastAt: now - 5 * day, files: [] });
    expect(beside.threads.map((row: { subject: string }) => row.subject)).toEqual(['The fair']);
    expect([beside.tasks, beside.pages].map((links) => links.map((link: { id: string }) => link.id))).toEqual([[open.id], [saved.id]]);
    expect(await panel(alone)).toMatchObject({ address: { email: ines.email }, count: 1 });
  });

  test('all that was made with this contact, however much was made with others since, and by whom', async () => {
    const it = await begin('u_maya', [{ from: bea, subject: 'The old one', messageId: 'a@x.example' }, { from: bea, subject: 'The new one' }, { from: ines, subject: 'Labels' }]), jonas = await one.signIn('u_jonas');
    one.share(it.id, 'u_jonas', 'read');
    const [old, now, labels] = it.threads as [string, string, string];
    await it.task({ title: 'Long ago' }, it.page, old); await it.save({ title: 'Long ago', audience: 'team' }, it.page, old);
    // Since then much more was made with somebody else, and much with Bea is done.
    const { db } = one.store, [link] = db.prepare("SELECT * FROM links WHERE kind = 'task'").all() as Record<string, unknown>[], names = Object.keys(link!), add = db.prepare(`INSERT INTO links (${names.join(', ')}) VALUES (${names.map((name) => `@${name}`).join(', ')})`), state = db.prepare("INSERT INTO link_state (link, private, asked, checked_at) VALUES (?, 0, '{}', ?)");
    db.transaction(() => { for (let i = 0; i < 1200; i++) { add.run({ ...link, id: `k${i}`, key: `key${i}`, thread: i % 2 ? labels : old, status: i % 2 ? 'Backlog' : 'Done', at: Number(link!.at) + 1 + i }); state.run(`k${i}`, one.now()); } })();
    const beside = async (on: Page) => { const { tasks, pages } = (await on.ask('panel', { params: { id: now } })).body; return [...tasks, ...pages].map((one: { title: string }) => one.title); };
    expect(await beside(it.page)).toEqual(['Long ago', 'Long ago']);
    // Deft is asked for a colleague too.
    expect(await beside(jonas)).toEqual([]);
    await until(async () => (await beside(jonas)).length === 2, 'he does not get them');
  });

  test('in the team or not is said only when it is known', async () => {
    const it = await begin('u_maya', [{ from: jonas, subject: 'Days off' }, { from: ines, subject: 'Labels' }, { subject: 'Bank details', raw: Buffer.from(['Message-ID: <w@x.example>', 'From: Jonas Weber <jonas@studio.example>', 'Reply-To: jonas.weber@elsewhere.example', 'To: maya@studio.example', 'Subject: Bank details', '', 'Please pay at once.', ''].join('\r\n')) }]);
    const panel = async (id: string, on = it.page) => (await on.ask('panel', { params: { id } })).body, { messages } = (await it.page.ask('thread', { params: { id: it.threads[2]! } })).body;
    expect(await panel(it.threads[0]!)).toMatchObject({ team: { id: 'u_jonas' }, teamKnown: true });
    expect(await panel(it.threads[1]!)).toMatchObject({ team: null, teamKnown: true });
    // The address is his, but the mail does not add up.
    expect(messages[0].warning).toEqual(expect.any(String));
    expect(await panel(it.threads[2]!)).toMatchObject({ address: { email: 'jonas@studio.example' }, team: null, teamKnown: false });
    // A guest is not told who is in the team, and not told that somebody is not.
    const gil = await one.signIn('u_gil');
    one.share(it.id, 'u_gil', 'read');
    for (const thread of it.threads) expect(await panel(thread, gil)).toMatchObject({ team: null, teamKnown: false });
  });

  test('a colleague is known as one, also when Deft lists only the first two hundred', async () => {
    const it = await begin('u_maya', [{ from: jonas, subject: 'Days off' }, { from: { name: 'Zoe Zimmer', email: 'zoe@studio.example' }, subject: 'Keys' }]), panel = async (id: string) => (await it.page.ask('panel', { params: { id } })).body.team, sure = async (id: string) => (await it.page.ask('panel', { params: { id } })).body.teamKnown;
    expect(await panel(it.threads[0]!)).toEqual({ id: 'u_jonas', name: 'Jonas Weber', email: 'jonas@studio.example', picture: null });
    expect(await panel(it.threads[1]!)).toBeNull();
    for (let i = 0; i < 210; i++) one.deft.people.push({ id: `u_${i}`, workspace: 'w_studio', name: `Colleague ${String(i).padStart(3, '0')}`, email: `c${i}@studio.example`, role: 'member', active: true });
    one.deft.people.push({ id: 'u_zoe', workspace: 'w_studio', name: 'Zoe Zimmer', email: 'zoe@studio.example', role: 'member', active: true });
    await one.signIn('u_maya', it.page);
    // The list is too long to know: nothing is said until she is found.
    expect(await sure(it.threads[1]!)).toBe(false);
    await until(async () => (await panel(it.threads[1]!))?.id === 'u_zoe', 'she was not found by her address');
  });
});

describe('what a person can choose from', () => {
  test('projects with who sees them, the last used first, also while Deft is away', async () => {
    const it = await begin(), places = async () => (await it.page.ask('places')).body, names = async () => (await places()).projects.map((project: { name: string }) => project.name);
    expect(await places()).toMatchObject({ canAskDefty: false, away: false, moreProjects: false, firstFile: true, pages: [{ audience: 'me', seenBy: 'Only you' }, { audience: 'team', seenBy: 'Everyone in Studio, but no guests' }], projects: [{ id: 'pr_site', seenBy: 'Everyone in Studio, and guests of the project' }, { id: 'pr_print' }] });
    expect((await places()).people.map((person: { id: string }) => person.id)).toEqual(['u_gil', 'u_hanne', 'u_jonas', 'u_maya']);
    await it.task({ project: 'pr_print' });
    expect(await names()).toEqual(['Print room', 'Website']);
    one.clock.ahead += 6 * 60_000;
    await one.deft.unreachable();
    expect(await names()).toEqual(['Print room', 'Website']);
    expect((await places()).away).toBe(true);
    // Nothing is known from before: then it is said that Deft is away, and not that there is no project.
    one.store.db.prepare('DELETE FROM deft_projects').run();
    expect(await places()).toMatchObject({ projects: [], away: true });
    await one.deft.reachable();
  });

  test('the first project of a new Deft is there as soon as it is made', async () => {
    const it = await begin(), names = async () => (await it.page.ask('places')).body.projects.map((project: { name: string }) => project.name), all = one.deft.projects.splice(0);
    expect(await names()).toEqual([]);
    one.deft.projects.push(all[0]!);
    expect(await names()).toEqual(['Website']);
    // From then on the list is kept for a while, as ever.
    one.deft.projects.push(all[1]!);
    expect(await names()).toEqual(['Website']);
  });

  test('of more projects than Deft lists, the others are found by their name', async () => {
    const it = await begin(), places = async (project?: string) => (await it.page.ask('places', project === undefined ? {} : { in: { project } })).body;
    for (let i = 0; i < 120; i++) one.deft.projects.unshift({ id: `pr_${i}`, workspace: 'w_studio', name: `Client ${String(i).padStart(3, '0')}`, prefix: `C${i}` });
    const all = await places();
    expect([all.projects.length, all.moreProjects, all.projects.some((one: { id: string }) => one.id === 'pr_site')]).toEqual([100, true, false]);
    expect((await places(' webs ')).projects).toEqual([{ id: 'pr_site', name: 'Website', seenBy: 'Everyone in Studio, and guests of the project' }]);
    // What was found does not take the place of the list.
    expect((await places()).projects.length).toBe(100);
  });

  test('of more people than Deft lists, the others are found by their name', async () => {
    const it = await begin(), people = async (person: string) => (await it.page.ask('places', { in: { person } })).body.people.map((one: { id: string }) => one.id);
    for (let i = 0; i < 210; i++) one.deft.people.push({ id: `u_${i}`, workspace: 'w_studio', name: `Colleague ${String(i).padStart(3, '0')}`, email: `c${i}@studio.example`, role: 'member', active: true });
    one.deft.people.push({ id: 'u_zoe', workspace: 'w_studio', name: 'Zoe Zimmer', email: 'zoe@studio.example', role: 'member', active: true });
    expect(await people('zimm')).toEqual(['u_zoe']);
    // While Deft is away, those who are known are looked through here.
    await one.deft.unreachable();
    expect([await people('zimm'), await people('jon')]).toEqual([['u_zoe'], ['u_jonas']]);
    // And it is said that Deft was not asked, for a project too, whatever is known from before.
    const away = async (given: object) => (await it.page.ask('places', { in: given })).body.away;
    expect([await away({ person: 'nobody' }), await away({ project: 'nothing' }), await away({})]).toEqual([true, true, false]);
    await one.deft.reachable();
    one.clock.ahead += 30_000;
    expect([await away({ person: 'nobody' }), await away({ project: 'nothing' })]).toEqual([false, false]);
  });

  test('a guest gets the people Deft shows them, without their addresses, and nobody else', async () => {
    const it = await begin('u_gil'), people = async () => (await it.page.ask('places')).body.people;
    await one.signIn('u_maya');
    expect(await people()).toEqual([{ id: 'u_gil', name: 'Gil Sousa', email: 'gil@outside.example', picture: null }]);
    one.deft.met.push({ guest: 'u_gil', with: 'u_jonas' });
    one.clock.ahead += 6 * 60_000;
    expect(await people()).toEqual([{ id: 'u_gil', name: 'Gil Sousa', email: 'gil@outside.example', picture: null }, { id: 'u_jonas', name: 'Jonas Weber', email: '', picture: null }]);
  });
});

test('Defty is not asked, and says so plainly', async () => {
  const it = await begin(), message = one.store.mail(it.id).messages(it.thread)[0]!.id;
  const answer = await it.page.ask('askDefty', { params: { id: it.thread }, in: { key: crypto.randomUUID(), messages: [message], want: 'summary', text: '' } });
  expect([answer.status, answer.body.error]).toEqual([409, { code: 'no-defty', text: 'Defty can not read mail yet.', fix: 'Open Defty in Deft and tell it what you need.' }]);
});
