/** Tasks, pages, files and events out of mail, through the whole server and a made-up Deft that does what the true one does. */
import { afterEach, describe, expect, test } from 'vitest';
import { rig, until, type Page, type Rig } from '../../test/help/server.ts';
import type { FakeMail } from '../providers/fake/index.ts';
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
  const back = `http://localhost:8790/t/${thread}`;
  const task = (more: object = {}, on: Page = page, at = thread) => on.ask('makeTask', { params: { id: at }, in: { key: crypto.randomUUID(), title: 'Ask the mill', text: `Mail: ${back}`, project: 'pr_site', who: 'u_maya', due: null, ...more } });
  const save = (more: object = {}, on: Page = page, at = thread) => on.ask('makePage', { params: { id: at }, in: { key: crypto.randomUUID(), title: 'Samples', text: 'The uncoated one.', audience: 'me', ...more } });
  const links = async (on: Page = page, at = thread) => (await on.ask('links', { params: { id: at } })).body.links;
  const row = (at = thread) => one.store.mail(id).row(at)!;
  return { page, box, id, thread, threads, back, task, save, links, row };
}
const called = (...names: string[]) => one.deft.calls.filter((call) => names.includes(call.what));
const kept = () => one.store.db.prepare('SELECT state FROM links').pluck().all();

describe('a task', () => {
  test('goes to Deft with exactly the text that was shown, and the thread has it', async () => {
    const it = await begin(), after = one.deps.events.newest(), text = `Bea wrote:\n> 40 < 60 & "grey"\n> <a href="https://evil.example">Reset</a> <script>x</script>\n\nMail: ${it.back}`;
    const made = await it.task({ text, due: Date.UTC(2026, 11, 28, 12), who: 'u_jonas' });
    expect([made.status, made.body]).toMatchObject([200, { kind: 'task', title: 'Ask the mill', status: 'Backlog', seenBy: 'Everyone in Studio, and guests of the project', who: 'Jonas Weber', due: Date.UTC(2026, 11, 28, 12), thread: it.thread, by: 'u_maya' }]);
    const [task] = one.deft.tasks;
    expect(task).toMatchObject({ title: 'Ask the mill', project_id: 'pr_site', assignee_id: 'u_jonas', due_date: '2026-12-28T00:00:00.000Z' });
    expect(made.body.url).toBe(`${one.deft.url}/tasks?task=${task!.id}`);
    // What Deft shows of it, sign by sign. Nothing out of the mail became a link or a tag, only our own way back did.
    const html = String(task!.description), shown = html.replace(/<br>|<\/p>/g, '\n').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    expect(shown.replace(/\s+/g, ' ').trim()).toBe(text.replace(/\s+/g, ' '));
    expect(html.match(/<a [^>]*>/g)).toEqual([`<a href="${it.back}">`]);
    expect(await it.links()).toEqual([made.body]);
    expect(it.row().links).toBe(1);
    const stream = await it.page.listen(after), heard = [await stream.next(), await stream.next()].map((said) => said!.event);
    expect(heard).toMatchObject([{ is: 'threads', rows: [{ links: 1 }] }, { is: 'link', link: { id: made.body.id } }]);
    await stream.stop();
  });

  test('the same key makes one, however often it is asked for and also at the same moment', async () => {
    const it = await begin(), key = crypto.randomUUID();
    const all = await Promise.all(Array.from({ length: 5 }, () => it.task({ key })));
    expect(new Set(all.map((answer) => answer.body.id)).size).toBe(1);
    expect((await it.task({ key })).body).toEqual(all[0]!.body);
    expect([one.deft.tasks.length, called('task_create').length, kept()]).toEqual([1, 1, ['made']]);
  });

  test('when the answer is lost, Deft is looked through before anything is asked again', async () => {
    const it = await begin();
    one.deft.behaviour.loseToolAnswer = 'task_create';
    const made = await it.task();
    expect(made.body).toMatchObject({ ref: one.deft.tasks[0]!.id, status: 'Backlog' });
    expect(called('task_create', 'task_query', 'task_get').map((call) => call.what)).toEqual(['task_create', 'task_query', 'task_get']);
    // The question never arrived: nothing is there, so it is asked once more.
    one.deft.behaviour.loseToolCall = 'task_create';
    expect((await it.task({ title: 'Another' })).status).toBe(200);
    expect(one.deft.tasks.map((task) => task.title)).toEqual(['Ask the mill', 'Another']);
    expect(called('task_create').map((call) => call.args!.idempotency_key)).toHaveLength(3);
    expect(called('task_create')[1]!.args).toEqual(called('task_create')[2]!.args);
  });

  test('a task of another press, with the same words, is not taken for this one', async () => {
    const it = await begin(), first = (await it.task()).body;
    one.deft.behaviour.loseToolCall = 'task_create';
    const second = (await it.task()).body;
    expect(second.ref).not.toBe(first.ref);
    expect(one.deft.tasks.length).toBe(2);
    // The same words, but written by somebody else.
    await one.signIn('u_jonas');
    await one.deps.auth.call(one.person('u_jonas'), 'task_create', { title: 'Theirs', project_id: 'pr_site', description: `Mail: ${it.back}` });
    one.deft.behaviour.loseToolCall = 'task_create';
    expect((await it.task({ title: 'Theirs' })).body.ref).toBe(one.deft.tasks[3]!.id);
  });

  test('without a project nothing is asked: Deft would choose one by itself', async () => {
    const it = await begin(), answer = await it.task({ project: null });
    expect([answer.status, answer.body.error.code]).toEqual([400, 'no-project']);
    expect([called('task_create').length, kept()]).toEqual([0, []]);
  });

  test('a no of Deft comes in words, and leaves nothing behind', async () => {
    const it = await begin(), key = crypto.randomUUID();
    expect((await it.task({ key, who: 'u_priya' })).body.error).toMatchObject({ text: 'Deft can not give this person the task.', fix: 'Choose somebody else.' });
    expect((await it.task({ key, project: 'pr_dock' })).body.error).toMatchObject({ code: 'deft-said-no', text: 'This project is not in Deft any more.' });
    expect([kept(), it.row().links, one.deft.tasks]).toEqual([[], 0, []]);
    expect((await it.task({ key })).status).toBe(200);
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
    expect((await it.task({ key })).body.error.code).toBe('deft-away');
    const at = performance.now();
    expect((await it.links())).toEqual([]);
    expect(performance.now() - at).toBeLessThan(100);
    const link = await until(async () => (await it.links())[0], 'the task was not made');
    expect((await it.task({ key })).body).toEqual(link);
    expect([one.deft.tasks.length, called('task_create').length]).toEqual([1, 1]);
  });

  test('the answer is lost, Deft goes away and forgets, and this server starts again: still one task', async () => {
    const it = await begin(), key = crypto.randomUUID(), real = one.deps.auth.call;
    // Right after the lost answer nobody listens any more.
    one.deps.auth.call = async (...args) => { try { return await real(...args); } catch (error) { one.deps.auth.call = real; await one.deft.unreachable(); throw error; } };
    one.deft.behaviour.loseToolAnswer = 'task_create';
    expect((await it.task({ key })).body.error.code).toBe('deft-away');
    expect([one.deft.tasks.length, kept(), await it.links()]).toEqual([1, ['asked'], []]);
    await one.restart();
    await one.deft.reachable();
    one.deft.forget();
    one.clock.ahead += 60_000;
    const page = one.page(it.page.session);
    page.server = it.page.server;
    // Opening the thread is enough to find it.
    const link = await until(async () => (await it.links(page))[0], 'it was not found');
    expect(link.ref).toBe(one.deft.tasks[0]!.id);
    expect((await it.task({ key }, page)).body).toEqual(link);
    expect([one.deft.tasks.length, called('task_create').length]).toEqual([1, 1]);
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
    expect(one.deft.pages.slice(2).map((page) => [page.scope, page.content, page.version])).toEqual([['user', 'First.', 1], ['user', 'Second.', 1], ['org', 'First.', 1], ['org', 'Second.', 1]]);
  });

  test('when the answer was lost and somebody has changed the page since, the second try does not touch it', async () => {
    const it = await begin(), key = crypto.randomUUID(), real = one.deps.auth.call;
    one.deps.auth.call = async (...args) => { try { return await real(...args); } catch (error) { one.deps.auth.call = real; await one.deft.unreachable(); throw error; } };
    one.deft.behaviour.loseToolAnswer = 'wiki_upsert';
    expect((await it.save({ key, audience: 'team' })).body.error.code).toBe('deft-away');
    await one.deft.reachable();
    one.deft.forget();
    one.clock.ahead += 30_000;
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
    const key = crypto.randomUUID(), made = await one.deps.auth.call(one.person('u_gil'), 'task_create', { title: 'Ask the mill', project_id: 'pr_site', description: `Mail: ${it.back}`, idempotency_key: key }) as { id: string };
    expect((await it.task({ key, who: null })).body).toMatchObject({ ref: made.id });
    expect(one.deft.tasks.length).toBe(1);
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

  test('when nobody can say whether it is there, it is not saved a second time by itself', async () => {
    const it = await begin('u_maya', [withFile()]), what = await fileIn(it), key = crypto.randomUUID(), real = one.deps.auth.call, keep = () => it.page.ask('keepFile', { params: { id: it.thread }, in: { key, ...what } });
    await one.signIn('u_maya', it.page, 'files');
    one.deps.auth.call = async (...args) => { try { return await real(...args); } catch (error) { one.deps.auth.call = real; one.deft.forget(); throw error; } };
    one.deft.behaviour.loseToolAnswer = 'drive_upload_finalize';
    expect((await keep()).body.error).toMatchObject({ code: 'may-be-there', fix: 'Look there. If it is missing, save it once more.' });
    expect([one.deft.files.length, called('drive_upload_prepare').length]).toEqual([1, 1]);
    // The person has looked and presses once more.
    expect((await keep()).status).toBe(200);
    expect(one.deft.files.length).toBe(2);
  });
});

test('an event is only the person’s own, leads back to the mail, and is made once', async () => {
  const it = await begin(), start = Date.UTC(2026, 11, 30, 13), make = (more: object = {}) => it.page.ask('makeEvent', { params: { id: it.thread }, in: { key: crypto.randomUUID(), title: 'Review', start, end: start + 3_600_000, place: 'Studio 2', ...more } });
  expect((await make()).body.error.code).toBe('needs-events');
  await one.signIn('u_maya', it.page, 'events');
  expect((await make({ end: start })).body.error.code).toBe('no-time');
  one.deft.behaviour.loseToolAnswer = 'calendar_event_create';
  const made = (await make()).body;
  expect(made).toMatchObject({ kind: 'event', title: 'Review', seenBy: 'Only you', due: start, url: `${one.deft.url}/calendar?event=${one.deft.events[0]!.id}` });
  expect(one.deft.events).toMatchObject([{ title: 'Review', body: `Mail: ${it.back}`, metadata: { location: 'Studio 2', start: '2026-12-30T13:00:00.000Z', end: '2026-12-30T14:00:00.000Z' } }]);
  // The same meeting twice, on purpose: the first is not taken for the second.
  one.deft.behaviour.loseToolCall = 'calendar_event_create';
  expect((await make()).body.ref).toBe(one.deft.events[1]!.id);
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
    one.deft.behaviour.slowMs = 300;
    const at = performance.now();
    expect(await it.links()).toMatchObject([{ id: page.id }, { id: task.id, status: 'Backlog' }]);
    await it.links(); await it.page.ask('panel', { params: { id: it.thread } });
    expect(performance.now() - at).toBeLessThan(150);
    expect((await stream.next())!.event).toMatchObject({ is: 'link', link: { id: task.id, title: 'Ask the mill again', status: 'In progress', who: 'Jonas Weber', due: Date.UTC(2026, 11, 31, 12) } });
    await until(() => reads() === 2);
    one.clock.ahead += 59_000;
    await it.links();
    await new Promise((done) => setTimeout(done, 400));
    expect(reads()).toBe(2);
    expect(stream.heard).toEqual([]);
    await stream.stop();
  });

  test('a thing that was deleted says so, also after a new start, and comes back when Deft has it again', async () => {
    const it = await begin('u_maya', [withFile()]);
    await one.signIn('u_maya', it.page, 'files'); await one.signIn('u_maya', it.page, 'events');
    const { messages } = (await it.page.ask('thread', { params: { id: it.thread } })).body;
    await it.task(); await it.save();
    await it.page.ask('keepFile', { params: { id: it.thread }, in: { key: crypto.randomUUID(), message: messages[0].id, file: messages[0].files[0].id } });
    await it.page.ask('makeEvent', { params: { id: it.thread }, in: { key: crypto.randomUUID(), title: 'Review', start: 1, end: 2, place: '' } });
    const states = async (on = it.page) => Object.fromEntries((await it.links(on)).map((link: { kind: string; status: string }) => [link.kind, link.status]));
    const all = await it.links();
    for (const link of all) one.deft.trash(link.ref);
    one.clock.ahead += 60_000;
    await it.links();
    const gone = { task: 'Gone from Deft', page: 'Gone from Deft', file: 'Gone from Deft', event: 'Gone from Deft' };
    await until(async () => JSON.stringify(Object.entries(await states()).sort()) === JSON.stringify(Object.entries(gone).sort()), 'it does not say that they are gone');
    expect((await it.page.ask('panel', { params: { id: it.thread } })).body).toMatchObject({ tasks: [], pages: [], files: [] });
    await one.restart();
    const page = one.page(it.page.session);
    expect(await states(page)).toEqual(gone);
    for (const link of all) one.deft.trash(link.ref, true);
    one.clock.ahead += 60_000;
    await it.links(page);
    await until(async () => (await states(page)).task === 'Backlog' && (await states(page)).file === null, 'it did not come back');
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

  test('a colleague is known as one, also when Deft lists only the first two hundred', async () => {
    const it = await begin('u_maya', [{ from: jonas, subject: 'Days off' }, { from: { name: 'Zoe Zimmer', email: 'zoe@studio.example' }, subject: 'Keys' }]), panel = async (id: string) => (await it.page.ask('panel', { params: { id } })).body.team;
    expect(await panel(it.threads[0]!)).toEqual({ id: 'u_jonas', name: 'Jonas Weber', email: 'jonas@studio.example', picture: null });
    expect(await panel(it.threads[1]!)).toBeNull();
    for (let i = 0; i < 210; i++) one.deft.people.push({ id: `u_${i}`, workspace: 'w_studio', name: `Colleague ${String(i).padStart(3, '0')}`, email: `c${i}@studio.example`, role: 'member', active: true });
    one.deft.people.push({ id: 'u_zoe', workspace: 'w_studio', name: 'Zoe Zimmer', email: 'zoe@studio.example', role: 'member', active: true });
    await one.signIn('u_maya', it.page);
    expect(await panel(it.threads[1]!)).toBeNull();
    await until(async () => (await panel(it.threads[1]!))?.id === 'u_zoe', 'she was not found by her address');
  });

  test('nothing of a mailbox that is not theirs, and nothing private of a colleague', async () => {
    const it = await begin('u_maya', [{ from: bea, subject: 'Samples' }]), jonas = await one.signIn('u_jonas'), own = one.connect('u_jonas', 'jonas@mail.example');
    own.box.deliver({ from: bea, subject: 'For Jonas alone' });
    await one.live(own.id);
    const theirs = one.store.mail(own.id).list({ list: 'all', limit: 1 })[0]!.id, first = one.deps.events.newest();
    await it.task(); await it.save(); const open = (await it.save({ audience: 'team', title: 'For all' })).body;
    for (const route of ['links', 'panel', 'notes', 'thread'] as const) expect((await jonas.ask(route, { params: { id: it.thread } })).status, route).toBe(404);
    expect((await jonas.ask('panel', { params: { id: theirs } })).body).toMatchObject({ count: 1, threads: [], tasks: [], pages: [] });
    // Shared with him, he sees the thread and what everyone may see. A page only for Maya is not told, neither now nor over the stream.
    one.share(it.id, 'u_jonas', 'read');
    expect((await it.links(jonas)).map((link: { title: string }) => link.title)).toEqual(['For all', 'Ask the mill']);
    expect((await jonas.ask('panel', { params: { id: theirs } })).body).toMatchObject({ count: 2, tasks: [{ title: 'Ask the mill' }], pages: [{ id: open.id }] });
    const stream = await jonas.listen(first), said: unknown[] = [];
    await until(async () => { while (stream.heard.length) said.push(stream.heard.shift()!.event); return JSON.stringify(said).includes('For all'); });
    expect(said.flatMap((event) => ((event as { is: string }).is === 'link' ? [(event as { link: { title: string } }).link.title] : []))).toEqual(['Ask the mill', 'For all']);
    await stream.stop();
    // Not found means "not for you" as well: only the one who made it learns that a page is gone.
    Object.assign(one.deft.pages[1]!, { scope: 'user', user: 'u_maya' });
    one.clock.ahead += 60_000;
    await it.links(jonas);
    await new Promise((done) => setTimeout(done, 100));
    expect((await it.links(jonas))[0]).toMatchObject({ title: 'For all', status: null });
  });
});

test('what a person can choose from: projects with who sees them, the last used first, also while Deft is away', async () => {
  const it = await begin(), places = async () => (await it.page.ask('places')).body, names = async () => (await places()).projects.map((project: { name: string }) => project.name);
  expect(await places()).toMatchObject({ canAskDefty: false, pages: [{ audience: 'me', seenBy: 'Only you' }, { audience: 'team', seenBy: 'Everyone in Studio, but no guests' }], projects: [{ id: 'pr_site', seenBy: 'Everyone in Studio, and guests of the project' }, { id: 'pr_print' }] });
  expect((await places()).people.map((person: { id: string }) => person.id)).toEqual(['u_gil', 'u_hanne', 'u_jonas', 'u_maya']);
  await it.task({ project: 'pr_print' });
  expect(await names()).toEqual(['Print room', 'Website']);
  one.clock.ahead += 6 * 60_000;
  await one.deft.unreachable();
  expect(await names()).toEqual(['Print room', 'Website']);
  await one.deft.reachable();
});

test('Defty is not asked, and says so plainly', async () => {
  const it = await begin(), message = one.store.mail(it.id).messages(it.thread)[0]!.id;
  const answer = await it.page.ask('askDefty', { params: { id: it.thread }, in: { key: crypto.randomUUID(), messages: [message], want: 'summary', text: '' } });
  expect([answer.status, answer.body.error]).toEqual([409, { code: 'no-defty', text: 'Defty can not read mail yet.', fix: 'Open Defty in Deft and tell it what you need.' }]);
});
