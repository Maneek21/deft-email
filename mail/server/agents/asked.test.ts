/** An assistant asks for a draft to be sent: where its person sees that, how the question ends, who else hears of it, and what a device is told while no page is open. */
import { randomUUID as uuid } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { Assistant } from '../../test/help/agent.ts';
import { until, type Page } from '../../test/help/server.ts';
import { begin, got, on, one, quiet, service, world } from '../push/test/start.ts';

world();
const ANA = { name: 'Ana Reed', email: 'ana@northwind.example' };
/** Maya with two threads, one of them put away, and an assistant that has drafted an answer in the first one that is asked for. */
async function drafted(note = 'Says yes to Thursday.', place: 'inbox' | 'archive' = 'archive', ask = true) {
  const { maya, box, id: mailbox } = await begin();
  box.deliver({ from: ANA, subject: 'Thursday', text: 'Good day', place, unread: false, at: Date.now() - 3_600_000 });
  box.deliver({ from: ANA, subject: 'Newer', text: 'Good day', unread: false });
  await one.live(mailbox);
  const thread = one.store.mail(mailbox).list({ list: 'all', limit: 9 }).find((row) => row.subject === 'Thursday')!.id, agent = new Assistant(one.running.url, one.agent('u_maya', ['read', 'file', 'draft'], [mailbox]).key);
  const mail = (await agent.must('read_thread', { thread })).mails_newest_first[0].mail, draft = await agent.must('write_draft', { key: uuid(), kind: 'reply', mailbox, mail, text: 'Yes' });
  if (ask) await agent.must('ask_to_send', { draft: draft.draft, note });
  return { maya, box, mailbox, thread, agent, draft: draft.draft as string };
}
const list = async (page: Page, more: object = {}) => (await page.ask('threads', { in: { where: 'inbox', ...more } })).body as { threads: any[]; total: number; groups: any };
const rowOf = async (page: Page, id: string) => (await page.ask('thread', { params: { id } })).body;
const act = async (page: Page, id: string, what: object) => (await page.ask('act', { in: { id: uuid(), threads: [{ id, seen: (await rowOf(page, id)).version }], ...what } })).body;

describe('the thread', () => {
  test('stands on top of what needs them, with the line of the assistant, wherever its mail lies', async () => {
    const { maya, thread, draft } = await drafted(), needs = await list(maya, { group: 'needs' });
    expect(needs.threads[0]).toMatchObject({ id: thread, subject: 'Thursday', group: 'needs', places: ['inbox', 'archive'], draft, asks: { by: 'Helper', note: 'Says yes to Thursday.', at: expect.any(Number) } });
    expect(needs.groups.needs.count).toBe(needs.total);
    expect((await list(maya)).threads.filter((row) => row.id === thread)).toHaveLength(1);
    // In every other list it stands where its mail does.
    expect((await list(maya, { where: 'archive' })).threads.map((row) => row.id)).toEqual([thread]);
  });
  test('"Not now" takes the question away and keeps the draft, which is still the one of the assistant', async () => {
    const { maya, thread, draft, agent } = await drafted();
    const { status, body } = await maya.ask('notNow', { params: { id: draft } });
    expect([status, body.askedToSend, body.edited, body.html]).toEqual([200, null, false, '<div>Yes</div>']);
    expect((await maya.ask('notNow', { params: { id: draft } })).status).toBe(200);
    expect((await list(maya)).threads.some((row) => row.id === thread)).toBe(false);
    expect((await rowOf(maya, thread)).draft).toBe(draft);
    // It can make it better and ask once more. It can not answer for the person.
    await agent.must('change_draft', { draft, revision: body.revision, text: 'Yes, at two' });
    await agent.must('ask_to_send', { draft, note: 'Now with the time.' });
    expect((await list(maya)).threads[0].asks.note).toBe('Now with the time.');
    expect((await one.inside(agent.key).ask('notNow', { server: maya.server, params: { id: draft } })).status).toBe(403);
  });
  test.each([['archive', { do: 'move', to: 'archive' }], ['bin', { do: 'move', to: 'bin' }], ['snooze', { do: 'snooze', until: Date.now() + 9e7 }], ['the rest', { do: 'group', group: 'rest' }]])('whoever puts it away (%s) is done with the question, and an undo brings it back', async (_, what) => {
    const { maya, thread, draft } = await drafted('Please', 'inbox'), done = await act(maya, thread, what), asked = async () => (await maya.ask('drafts')).body.drafts.find((one_: any) => one_.id === draft).askedToSend?.note ?? null;
    expect(done.rows[0].asks).toBeUndefined();
    expect([await asked(), (await list(maya, { group: 'needs' })).threads.some((row) => row.id === thread)]).toEqual([null, false]);
    await maya.ask('undo', { params: { id: done.id } });
    expect([await asked(), (await list(maya, { group: 'needs' })).threads[0].id]).toEqual(['Please', thread]);
  });
  test('reading, a star and a label leave the question, and so does what the assistant files itself', async () => {
    const { maya, thread, agent } = await drafted('Please', 'inbox');
    await act(maya, thread, { do: 'read', read: false }); await act(maya, thread, { do: 'star', star: true });
    await agent.must('file_threads', { threads: [{ thread, version: (await rowOf(maya, thread)).version }], do: 'archive' });
    expect((await list(maya)).threads[0]).toMatchObject({ id: thread, asks: { note: 'Please' } });
  });
  test('an undo does not bring back a question whose draft has gone, and not over a newer one', async () => {
    const { maya, thread, draft, agent } = await drafted('First', 'inbox'), done = await act(maya, thread, { do: 'move', to: 'archive' });
    await agent.must('ask_to_send', { draft, note: 'Second' });
    await maya.ask('undo', { params: { id: done.id } });
    expect((await list(maya)).threads[0].asks.note).toBe('Second');
    const again = await act(maya, thread, { do: 'move', to: 'archive' });
    await maya.ask('dropDraft', { params: { id: draft } });
    expect((await maya.ask('undo', { params: { id: again.id } })).status).toBe(200);
    expect((await rowOf(maya, thread)).asks).toBeUndefined();
  });
  test('an undo does not bring back a question that was asked anew since, also when the person has said "Not now" to that one', async () => {
    const { maya, thread, draft, agent } = await drafted('First', 'inbox'), done = await act(maya, thread, { do: 'move', to: 'archive' });
    await agent.must('ask_to_send', { draft, note: 'Second' });
    await maya.ask('notNow', { params: { id: draft } });
    expect((await maya.ask('undo', { params: { id: done.id } })).status).toBe(200);
    expect([(await rowOf(maya, thread)).asks, (await rowOf(maya, thread)).places]).toEqual([undefined, ['inbox']]);
  });
  test('it is told to the open pages of that person, row and draft', async () => {
    const { maya, thread, draft, agent } = await drafted('x', 'inbox', false), after = (await maya.ask('me')).body.event, stream = await maya.listen(after);
    await agent.must('ask_to_send', { draft, note: 'Ready' });
    const heard = [(await stream.next())!.event, (await stream.next())!.event] as any[];
    expect(heard.find((it) => it.is === 'threads').rows[0]).toMatchObject({ id: thread, asks: { note: 'Ready' } });
    expect(heard.find((it) => it.is === 'draft').draft.askedToSend).toMatchObject({ by: 'Helper', note: 'Ready' });
    await stream.stop();
  });
  test('it is over when the mail goes', async () => {
    const { maya, thread, draft } = await drafted(), { drafts } = (await maya.ask('drafts')).body, { revision } = drafts.find((it: any) => it.id === draft);
    expect((await maya.ask('send', { params: { id: draft }, in: { revision, key: uuid() } })).status).toBe(200);
    expect((await rowOf(maya, thread)).asks).toBeUndefined();
  });
  test('blanks do not push the words of a note out of sight, not those of Braille either', async () => {
    const { maya, agent, draft } = await drafted();
    await agent.must('ask_to_send', { draft, note: `Says yes.${'\u2800'.repeat(200)} \n\u2800The price is new.` });
    expect((await maya.ask('drafts')).body.drafts.find((it: any) => it.id === draft).askedToSend.note).toBe('Says yes. The price is new.');
    expect((await agent.does('ask_to_send', { draft, note: '\u2800\u2800' })).text).toBe('The note has no visible text. Write one line for the person.');
  });
  test('a draft that goes to nobody is not asked for', async () => {
    const { mailbox, agent } = await drafted(), { draft } = await agent.must('write_draft', { key: uuid(), kind: 'new', mailbox, text: 'x' });
    expect((await agent.does('ask_to_send', { draft, note: 'x' })).text).toBe('This draft goes to nobody yet. Say with "change_draft" who gets it.');
  });
});

test('a colleague in a shared mailbox sees nothing of it but what was done to threads, with the names of the assistant and of its person', async () => {
  const { maya, box, mailbox, thread, agent, draft } = await drafted('Only for Maya', 'inbox'), jonas = await one.signIn('u_jonas');
  one.share(mailbox, 'u_jonas', 'manage');
  await act(maya, thread, { do: 'group', group: 'rest' });
  await agent.must('file_threads', { threads: [{ thread, version: (await rowOf(maya, thread)).version }], do: 'group', group: 'needs' });
  await agent.must('ask_to_send', { draft, note: 'Only for Maya' });
  const row = await rowOf(jonas, thread);
  expect([row.why, row.asks, row.draft]).toEqual(['Helper, for Maya Lindqvist, moved it here', undefined, null]);
  expect((await jonas.ask('drafts')).body.drafts).toEqual([]);
  expect((await jonas.ask('agents')).body.agents).toEqual([]);
  const after = (await jonas.ask('me')).body.event - 6, stream = await jonas.listen(after);
  await agent.must('file_threads', { threads: [{ thread, version: (await rowOf(maya, thread)).version }], do: 'star' });
  const said = JSON.stringify([row, (await list(jonas)), (await stream.next())!.event, (await stream.next())!.event]);
  expect(said).not.toMatch(/Only for Maya|askedToSend|"asks"/);
  await stream.stop();
  // Once the mail has gone, it says who wrote it and who sent it.
  const { revision } = (await maya.ask('drafts')).body.drafts.find((it: any) => it.id === draft);
  await maya.ask('send', { params: { id: draft }, in: { revision, key: uuid() } });
  one.clock.ahead += 60_000; one.deps.inside.emit('outgoing', mailbox);
  await until(() => box.went.length === 1);
  await until(async () => (await rowOf(jonas, thread)).messages.at(-1).sentBy);
  expect((await rowOf(jonas, thread)).messages.at(-1)).toMatchObject({ draftedBy: 'Helper', sentBy: { name: 'Maya Lindqvist' } });
});

describe('a device while no page is open', () => {
  test('is told once for each draft, also when it only hears of what needs the person', async () => {
    const { maya, thread, agent, draft } = await drafted('x', 'archive', false), browser = service.browser();
    await on(maya, browser, { which: 'needs' } as never);
    await agent.must('ask_to_send', { draft, note: 'secret line' });
    const [first] = await got(browser);
    expect(first!.said).toMatchObject({ tag: thread, title: 'Helper asks you to send a mail', body: 'Re: Thursday', threads: [thread], back: [thread] });
    expect(JSON.stringify(first!.said)).not.toContain('secret line');
    await maya.ask('notNow', { params: { id: draft } });
    await agent.must('ask_to_send', { draft, note: 'again' });
    await quiet();
    expect(browser.got.filter((it) => 'title' in it.said)).toHaveLength(1);
  });
  test('is told once for each draft also when the agent asks again after many days, and when the draft came back out of a mail that was taken back', async () => {
    const { maya, mailbox, agent } = await drafted('x', 'archive', false), browser = service.browser(), HOUR = 3_600_000;
    await on(maya, browser);
    const { draft, revision } = await agent.must('write_draft', { key: uuid(), kind: 'new', mailbox, to: ['a@b.example'], subject: 'New', text: 'x' }), asks = () => agent.must('ask_to_send', { draft, note: 'x' });
    await asks(); await got(browser);
    // It names the draft, so that the page can take it away.
    expect(browser.got[0]!.said).toMatchObject({ threads: [], where: 'drafts', drafts: [draft] });
    const days = async (n: number) => { one.clock.ahead += n * 24 * HOUR; await one.signIn('u_maya', maya); one.deps.inside.emit('said'); await quiet(); };
    await days(4);
    await asks(); await quiet();
    // Sent for later, taken back after some days, and asked about once more.
    const { body: out } = await maya.ask('send', { params: { id: draft }, in: { revision, key: uuid(), at: one.now() + 9 * 24 * HOUR } });
    await days(5);
    expect((await maya.ask('takeBack', { params: { id: out.id } })).status).toBe(200);
    await asks(); await quiet();
    expect(browser.got.filter((it) => 'title' in it.said)).toHaveLength(1);
    // With the draft its row goes too.
    await maya.ask('dropDraft', { params: { id: draft } });
    await days(4);
    expect(one.store.db.prepare("SELECT count(*) FROM push_mail WHERE mail LIKE 'draft:%'").pluck().get()).toBe(0);
  });
  test('is told of a question that came again after one that was taken back before anybody heard of it', async () => {
    const { maya, thread, agent, draft } = await drafted('x', 'archive', false), browser = service.browser(), { revision } = (await maya.ask('drafts')).body.drafts.find((it: any) => it.id === draft);
    await on(maya, browser);
    await agent.must('ask_to_send', { draft, note: 'x' });
    await agent.must('change_draft', { draft, revision, text: 'Yes, at two' });
    await quiet();
    expect(browser.got).toEqual([]);
    await agent.must('ask_to_send', { draft, note: 'Now it is ready' });
    expect((await got(browser))[0]!.said).toMatchObject({ tag: thread, title: 'Helper asks you to send a mail' });
  });
  test('says nothing of it when nothing may be said, and in quiet hours it waits', async () => {
    const { maya, mailbox, thread, agent, draft } = await drafted('x', 'archive', false), browser = service.browser(), zone = 'UTC', hour = (ms: number) => new Date(one.now() + ms).toISOString().slice(11, 16);
    await on(maya, browser, { says: 'that', quiet: { from: hour(-3_600_000), to: hour(3_600_000), zone } } as never);
    await agent.must('ask_to_send', { draft, note: 'x' });
    await quiet();
    expect(browser.got).toEqual([]);
    const [device] = (await maya.ask('devices')).body.devices;
    await maya.ask('changeDevice', { params: { id: device.id }, in: { quiet: null } });
    one.deps.inside.emit('said');
    const [first] = await got(browser);
    expect(first!.said).toMatchObject({ tag: 'mail', title: 'A draft waits for you', body: 'Open Email to read it.', threads: [thread] });
    expect(first!.said).not.toHaveProperty('where');
    // A new mail stands in no thread.
    const other = await agent.must('write_draft', { key: uuid(), kind: 'new', mailbox, to: ['a@b.example'], subject: 'New', text: 'x' });
    await agent.must('ask_to_send', { draft: other.draft, note: 'x' });
    await until(() => browser.got.length === 2);
    expect(browser.got[1]!.said).toMatchObject({ title: 'A draft waits for you', threads: [thread] });
    // When that is all there is, the notice leads to the drafts.
    await maya.ask('notNow', { params: { id: draft } });
    const third = await agent.must('write_draft', { key: uuid(), kind: 'new', mailbox, to: ['a@b.example'], subject: 'Newer', text: 'x' });
    await agent.must('ask_to_send', { draft: third.draft, note: 'x' });
    await until(() => browser.got.length === 3);
    expect(browser.got[2]!.said).toMatchObject({ title: 'A draft waits for you', threads: [], where: 'drafts' });
  });
  test('is told of eighty questions in one notice that names as many as it can hold, the newest of them', async () => {
    const { maya, box, mailbox, agent } = await drafted('x', 'archive', false), browser = service.browser(), hour = (ms: number) => new Date(one.now() + ms).toISOString().slice(11, 16);
    for (let i = 0; i < 40; i++) box.deliver({ from: ANA, subject: `Paper ${i}`, text: 'Good day', at: Date.now() - 1000 * (100 - i) });
    one.deps.inside.emit('check', mailbox);
    await until(() => one.store.mail(mailbox).list({ list: 'all', limit: 99 }).length === 42);
    await on(maya, browser, { quiet: { from: hour(-3_600_000), to: hour(3_600_000), zone: 'UTC' } });
    const file = one.store.mail(mailbox), ids: string[] = [], asks = async (more: object) => { const { draft, thread } = await agent.must('write_draft', { key: uuid(), mailbox, text: 'Yes', ...more }); await agent.must('ask_to_send', { draft, note: 'x' }); one.clock.ahead += 1000; ids.push(thread ?? draft); };
    for (let i = 0; i < 40; i++) { const thread = file.list({ list: 'all', limit: 99 }).find((row) => row.subject === `Paper ${i}`)!.id; await asks({ kind: 'reply', mail: file.messages(thread)[0]!.id }); await asks({ kind: 'new', to: ['a@b.example'], subject: `New ${i}` }); }
    await maya.ask('changeDevice', { params: { id: (await maya.ask('devices')).body.devices[0].id }, in: { quiet: null } });
    one.deps.inside.emit('said');
    const { threads, back, drafts, title } = (await got(browser))[0]!.said as { threads: string[]; back: string[]; drafts: string[]; title: string };
    expect([title, threads[0], drafts.at(-1), back]).toEqual(['80 drafts wait for you to send them', ids.at(-2), ids.at(-1), threads]);
    expect(Math.min(threads.length, drafts.length)).toBeGreaterThan(10);
    await quiet();
    expect(browser.got).toHaveLength(1);
  }, 60_000);
  test('hears nothing when the person has answered it before it was told, and a colleague hears nothing at all', async () => {
    const { maya, mailbox, agent, draft } = await drafted('x', 'archive', false), browser = service.browser(), his = service.browser(), jonas = await one.signIn('u_jonas');
    one.share(mailbox, 'u_jonas', 'manage');
    await on(maya, browser); await on(jonas, his);
    const asked = agent.must('ask_to_send', { draft, note: 'x' });
    await asked; await maya.ask('notNow', { params: { id: draft } });
    await quiet();
    expect([browser.got, his.got]).toEqual([[], []]);
  });
});
