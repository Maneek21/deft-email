/** A reading that was stopped is not the last word: the time was over, the thread ended, the computer slept. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';
import { rig, until, type Page, type Rig } from '../../test/help/server.ts';
import { Threads, threads } from './apart.ts';
import { FORM, readForStore, type View } from './kept.ts';
import { LIMITS } from './limits.ts';
import { PATIENCE, readOptionsFor } from './serve.ts';

const MINUTE = 60_000, healthy = threads.own, waits = PATIENCE.ms;
/** In these threads a mail with "This never ends" in it does not end. */
const sick = (ms = 300) => new Threads({ file: new URL('./test/never.ts', import.meta.url), job: 'test', ms, headMs: 300 });
let one: Rig, maya: Page, box: ReturnType<Rig['connect']>, n = 0;
beforeAll(async () => { one = await rig(); maya = await one.signIn('u_maya'); box = one.connect('u_maya', 'maya@studio.example'); await one.live(box.id); });
afterEach(() => { threads.own = healthy; PATIENCE.ms = waits; vi.restoreAllMocks(); });
afterAll(() => one.stop());

const mail = (words: string, more = '') => Buffer.from(`From: Pat Doe <pat@a.example>\r\nTo: maya@studio.example\r\nMessage-ID: <again-${++n}@a.example>\r\n${more}Subject: Endless ${n}\r\n\r\n${words}\r\n`);
/** It comes in like any other, through the sync. */
async function arrive(raw: Buffer): Promise<string> {
  const ref = box.box.deliver({ raw });
  one.deps.inside.emit('check', box.id);
  const id = await until(() => file().byRef(ref)?.id, 'the mail did not come in'), { stopped } = view(id);
  // The clock of the test is ahead of the one of this computer.
  if (stopped) file().setPart(id, 'view', { ...view(id), stopped: { ...stopped, at: one.store.now() } });
  return id;
}
const file = () => one.store.mail(box.id), view = (id: string) => file().part<View>(id, 'view')!, threadOf = (id: string) => file().message(id)!.thread;
const open = async (id: string) => (await maya.ask('thread', { params: { id: threadOf(id) } })).body.messages.find((it: { id: string }) => it.id === id);
/** How often mail is read while this goes on. */
const readings = () => { const spy = vi.spyOn(threads.own, 'do'); return () => spy.mock.calls.filter(([name]) => name === 'read').length; };

test('whoever opens such a mail after a minute has it read again, and then its words are everywhere', async () => {
  threads.own = sick();
  const id = await arrive(mail('This never ends, but it says kettle'));
  expect(await open(id)).toMatchObject({ text: '', missing: expect.stringMatching(/^This mail could not be read\./) });
  expect(view(id)).toMatchObject({ form: FORM, stopped: { times: 1 } });
  threads.own = healthy;
  // Not at once: what breaks the reader would do it again.
  const read = readings();
  expect([(await open(id)).text, read()]).toEqual(['', 0]);
  one.clock.ahead += MINUTE;
  expect(await open(id)).toMatchObject({ text: 'This never ends, but it says kettle', missing: null });
  expect([read(), view(id).stopped, file().row(threadOf(id))!.snippet]).toEqual([1, undefined, 'This never ends, but it says kettle']);
  expect((await maya.ask('search', { in: { q: 'kettle' } })).body.hits.map((hit: { message: string }) => hit.message)).toEqual([id]);
  await open(id);
  expect(read()).toBe(1);
});

test('it rests twice as long after each time, up to an hour', async () => {
  threads.own = sick(60);
  const id = await arrive(mail('This never ends')), rested: number[] = [];
  for (const minutes of [1, 2, 4, 8, 16, 32, 60, 60]) {
    const read = readings();
    one.clock.ahead += minutes * MINUTE - 5000;
    await open(id);
    const early = read();
    one.clock.ahead += 5000;
    await open(id);
    rested.push(early, read());
    vi.restoreAllMocks();
  }
  expect(rested).toEqual(Array(8).fill([0, 1]).flat());
  // A clock that was set back does not keep it for ever.
  file().setPart(id, 'view', { ...view(id), stopped: { at: one.store.now() + 1000 * MINUTE, times: 3 } });
  threads.own = healthy;
  expect((await open(id)).text).toBe('This never ends');
});

test('a person who asks for it has it read at once, an agent does not', async () => {
  threads.own = sick();
  const id = await arrive(mail('This never ends')), { key } = one.agent('u_maya', ['read'], [box.id]), helper = one.inside(key);
  threads.own = healthy;
  const read = readings();
  expect([(await helper.ask('message', { params: { id } })).body.text, read()]).toEqual(['', 0]);
  expect([(await maya.ask('message', { params: { id } })).body.text, read()]).toEqual(['This never ends', 1]);
  // One that is whole is not read again, however often it is asked for.
  await maya.ask('message', { params: { id } });
  expect(read()).toBe(1);
});

test('a stopped reading takes the place of no words, and the newer reader tries again', async () => {
  const id = await arrive(mail('This never ends')), older = { ...view(id), form: FORM - 1, html: '<div>What the older reader saw</div>', text: 'What the older reader saw' };
  file().setPart(id, 'view', older);
  threads.own = sick();
  const before = file().message(id)!, row = file().row(threadOf(id))!;
  expect(await open(id)).toMatchObject({ text: older.text, html: older.html, missing: null });
  expect(view(id)).toEqual({ ...older, stopped: { at: expect.any(Number), times: 1 } });
  expect([file().message(id), file().row(threadOf(id))]).toEqual([before, row]);
  const read = readings();
  await open(id);
  expect(read()).toBe(0);
  threads.own = healthy;
  one.clock.ahead += MINUTE;
  expect(await open(id)).toMatchObject({ text: 'This never ends' });
  expect(view(id)).toMatchObject({ form: FORM, text: 'This never ends' });
  expect(view(id).stopped).toBeUndefined();
});

test('a mail that breaks the reader holds up no other: not in the line, and not in its thread', async () => {
  const own = sick(700), raw = mail('This never ends'), good = readFileSync(join(import.meta.dirname, 'test/mails/head-plain.eml')), order: string[] = [];
  // As many as there are threads, and all of them before the others.
  await Promise.all([...Array.from({ length: LIMITS.workers }, () => own.do('read', [raw], 700, true).catch(() => { order.push('stopped'); })), ...Array.from({ length: 20 }, () => own.do('read', [good]).then(() => { order.push('read'); }))]);
  expect(order.slice(0, order.lastIndexOf('read')).filter((what) => what === 'stopped').length).toBeLessThan(LIMITS.workers);

  threads.own = sick(300);
  const id = await arrive(raw), other = await arrive(mail('The next one', `References: <again-${n}@a.example>\r\nIn-Reply-To: <again-${n}@a.example>\r\n`));
  expect(threadOf(other)).toBe(threadOf(id));
  threads.own = sick(1500); PATIENCE.ms = 50;
  one.clock.ahead += MINUTE;
  const { body } = await maya.ask('thread', { params: { id: threadOf(id) } });
  expect(body.messages.map((it: { text: string }) => it.text)).toEqual(['', 'The next one']);
  // It is still being read.
  expect(view(id).stopped!.times).toBe(1);
  // Two who open it meanwhile wait for one reading, and what it found is told when it is over.
  const read = readings();
  await open(id);
  expect(read()).toBe(0);
  await until(() => view(id).stopped!.times === 2, 'the reading did not end');
});

test('what was read behind the answer is told to the page', async () => {
  threads.own = sick();
  const id = await arrive(mail('This never ends. This takes a while'));
  // This time it only takes a while.
  threads.own = sick(5000);
  file().setPart(id, 'raw', new Uint8Array(mail('This takes a while')));
  PATIENCE.ms = 0;
  one.clock.ahead += MINUTE;
  const { version, messages } = (await maya.ask('thread', { params: { id: threadOf(id) } })).body;
  expect(messages[0].text).toBe('');
  await until(() => file().row(threadOf(id))!.version > version, 'nobody was told');
  expect(await open(id)).toMatchObject({ text: 'This takes a while' });
});

test('our own mail that is on its way is read once more like any other, and the page hears of it', async () => {
  const id = await arrive(mail('Which one?')), thread = threadOf(id), draft = (await maya.ask('newDraft', { in: { mode: 'reply', mailbox: box.id, thread, answers: id, to: [{ name: 'Pat', email: 'pat@a.example' }], html: '<p>This never ends, but it says teapot</p>', key: crypto.randomUUID() } })).body;
  // It goes tomorrow, so no copy of it lies in Sent.
  expect((await maya.ask('send', { params: { id: draft.id }, in: { revision: draft.revision, key: crypto.randomUUID(), at: one.now() + 24 * 60 * MINUTE } })).status).toBe(200);
  const own = async () => (await maya.ask('thread', { params: { id: thread } })).body.messages.find((it: { mine: boolean }) => it.mine), times = async (minutes: number) => { const read = readings(), before = read(); one.clock.ahead += minutes * MINUTE; const shown = await own(); return [read() - before, shown.text.includes('teapot'), shown.missing === null]; };
  threads.own = sick();
  expect(await own()).toMatchObject({ text: '', missing: expect.stringMatching(/^This mail could not be read\./) });
  expect(await times(0)).toEqual([0, false, false]);
  // Stopped once more: now it rests for two minutes.
  expect(await times(1.1)).toEqual([1, false, false]);
  expect(await times(1.1)).toEqual([0, false, false]);
  threads.own = healthy;
  // Whoever opens the thread does not wait for long, and hears when it is there.
  PATIENCE.ms = 0;
  const events = await maya.listen(one.deps.events.newest());
  await times(1);
  await until(() => events.heard.some(({ event }) => event.is === 'threads' && event.rows.some((row) => row.id === thread)), 'the page was not told');
  expect(await times(0)).toEqual([0, true, true]);
  await events.stop();
});
test('one that can not be fetched is shown as it is here, and that is no stopped reading', async () => {
  threads.own = sick();
  const id = await arrive(mail(`This never ends ${'and goes on '.repeat(15_000)}`));
  threads.own = healthy;
  one.clock.ahead += MINUTE;
  box.box.behaviour.cut.push('before');
  expect(await open(id)).toMatchObject({ text: '', missing: expect.any(String) });
  expect(view(id).stopped!.times).toBe(1);
  expect((await open(id)).text).toContain('and goes on');
});
