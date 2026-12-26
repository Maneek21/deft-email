/** A thread that comes back by itself is told like mail that comes: once for each time, by the same rules, with words of its own. */
import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { ThreadRow } from '../../shared/types.ts';
import { until, type Page } from '../../test/help/server.ts';
import { filesIn, folder } from '../../test/help/store.ts';
import type { FakeMailbox } from '../providers/fake/index.ts';
import { restore } from '../store/restore.ts';
import { cameBack, GATHER } from './notices.ts';
import { BEA, begin, got, HOUR, on, one, OSCAR, quiet, second, service, world } from './test/start.ts';

world();
let place: ReturnType<typeof folder>, backups: string;
beforeEach(() => { place = folder(); mkdirSync(backups = join(place.path, 'backups')); });
afterEach(() => place.remove());

const rows = async (page: Page, where = 'all'): Promise<ThreadRow[]> => (await page.ask('threads', { in: { where } })).body.threads;
const rowOf = async (page: Page, subject: string, where?: string) => (await rows(page, where)).find((it) => it.subject === subject)!;
const act = async (page: Page, subject: string, what: object) => { const { id, version } = await rowOf(page, subject); expect((await page.ask('act', { in: { id: randomUUID(), threads: [{ id, seen: version }], ...what } })).status).toBe(200); return id; };
const sleep = (page: Page, subject: string, hours: number) => act(page, subject, { do: 'snooze', until: one.now() + hours * HOUR });
/** Time goes on, and the mailbox is looked at once more. */
const pass = (id: string, hours: number) => { one.clock.ahead += hours * HOUR; one.deps.inside.emit('check', id); };
const said = (browser: { got: { said: { title: string; body: string } }[] }) => browser.got.map((it) => [it.said.title, it.said.body]);
/** A mail that was read long ago, and that nobody hears of. */
const old = (box: FakeMailbox, subject: string, more: object = {}) => box.deliver({ from: BEA, subject, messageId: `${subject.toLowerCase().replaceAll(' ', '-')}@x.example`, unread: false, at: one.now() - 3 * HOUR, ...more });
/** Answers a thread, asks to be reminded, and waits until the answer has gone. */
async function answer(page: Page, mailbox: string, subject: string, hours: number) {
  const { id: thread } = await rowOf(page, subject), { messages } = (await page.ask('thread', { params: { id: thread } })).body;
  const draft = (await page.ask('newDraft', { in: { key: randomUUID(), mode: 'reply', mailbox, thread, answers: messages.at(-1).id, to: [BEA], subject: `Re: ${subject}`, html: '<p>Which one?</p>', remind: { at: one.now() + hours * HOUR } } })).body;
  expect((await page.ask('send', { params: { id: draft.id }, in: { revision: draft.revision, key: randomUUID() } })).status).toBe(200);
  one.clock.ahead += 60_000;
  one.deps.inside.emit('outgoing', mailbox);
  await until(async () => (await rowOf(page, subject)).waits?.back === null, 'it does not wait');
  return thread;
}

describe.each(['labels', 'folders'] as const)('a mailbox with %s', (style) => {
  test('a snooze that is over: from whom and what about, once, and once more the next time', async () => {
    const { maya, box, id } = await begin(style), browser = service.browser();
    old(box, 'Paper samples');
    await one.live(id);
    // It hears only of what needs the person, and this mail does not. They asked for it.
    await on(maya, browser, { which: 'needs' });
    const thread = await sleep(maya, 'Paper samples', 2);
    await quiet();
    expect(browser.got).toEqual([]);
    pass(id, 2);
    expect((await got(browser))[0]!.said).toMatchObject({ tag: thread, title: 'Bea Oduya', body: 'Paper samples', threads: [thread], back: [thread] });
    pass(id, 1);
    await quiet();
    expect(browser.got.length).toBe(1);
    await sleep(maya, 'Paper samples', 1);
    pass(id, 1);
    await got(browser, 2);
    await quiet();
    expect(said(browser)).toEqual([['Bea Oduya', 'Paper samples'], ['Bea Oduya', 'Paper samples']]);
  });

  test('nobody has answered: that and what about, to whoever waited and to nobody else', async () => {
    const { maya, box, id } = await begin(style), jonas = await one.signIn('u_jonas'), hers = service.browser(), his = service.browser();
    old(box, 'Paper samples');
    await one.live(id);
    one.share(id, 'u_jonas', 'read');
    await on(maya, hers, { which: 'needs' }); await on(jonas, his);
    const thread = await answer(maya, id, 'Paper samples', 5);
    pass(id, 5);
    const [first] = await got(hers);
    expect(first!.said).toMatchObject({ tag: thread, title: 'Nobody has answered yet', body: 'Re: Paper samples', threads: [thread], back: [thread] });
    // The number on the icon is the one that the page shows.
    expect(first!.said.needs).toBe((await maya.ask('threads', { in: { where: 'inbox', group: 'needs' } })).body.total);
    expect(first!.said.needs).toBe(1);
    pass(id, 1);
    await quiet();
    expect([hers.got.length, his.got]).toEqual([1, []]);
  });
});

test('an answer that wakes a thread is told by itself, and so is one that comes while the mail that slept is not here', async () => {
  const { maya, box, id } = await begin(), browser = service.browser();
  old(box, 'Paper samples'); old(box, 'Cover');
  await one.live(id);
  await on(maya, browser);
  await sleep(maya, 'Paper samples', 2);
  box.deliver({ from: BEA, subject: 'Re: Paper samples', messageId: 'more@x.example', answers: ['paper-samples@x.example'], at: one.now() });
  await got(browser);
  pass(id, 3);
  await quiet();
  expect(said(browser)).toEqual([['Bea Oduya', 'Re: Paper samples']]);
  await sleep(maya, 'Cover', 2);
  // The mailbox is filled again, and the mail that slept can not be had yet.
  const { ref } = one.store.mail(id).byMessageId('cover@x.example')[0]!, provider = one.deps.providers.of(id), page = provider.page.bind(provider);
  let away = true;
  provider.page = async (...asked) => { const it = await page(...asked); return away ? { ...it, messages: it.messages.filter((mail) => mail.ref !== ref), later: it.messages.some((mail) => mail.ref === ref) ? [ref] : [] } : it; };
  const get = provider.get.bind(provider);
  provider.get = async (refs, signal, later) => { const it = await get(refs, signal, later); if (!away || !refs.includes(ref)) return it; later?.add(ref); return it.filter((mail) => mail.ref !== ref); };
  one.store.emptyMailbox(id);
  one.deps.inside.emit('check', id);
  await until(() => one.store.mail(id).state<{ over: boolean }>('fill')?.over && !one.store.mail(id).byRef(ref), 'it was not filled');
  box.deliver({ from: OSCAR, subject: 'Re: Cover', messageId: 'cover-2@x.example', answers: ['cover@x.example'], at: one.now() });
  await got(browser, 2);
  away = false;
  pass(id, 3);
  await until(() => one.store.mail(id).byRef(ref)?.place === 'inbox', 'it did not come back');
  await quiet();
  expect(said(browser)).toEqual([['Bea Oduya', 'Re: Paper samples'], ['Oscar Lind', 'Re: Cover']]);
});

test('what comes back in one step has one time, also on a clock that goes on meanwhile', async () => {
  const { id, maya } = await begin(), browser = service.browser();
  await on(maya, browser);
  let now = one.now();
  const store = Object.create(one.store, { now: { value: () => now++ } }) as typeof one.store, back = (thread: string) => ({ thread, message: `${id}.${thread}`, until: now, person: 'nobody' });
  cameBack({ store, access: one.deps.access }, id, 'snooze', [back('a'), back('b'), back('c')]);
  expect(one.store.db.prepare('SELECT count(*) AS n, count(DISTINCT at) AS times FROM push_mail WHERE back IS NOT NULL').get()).toEqual({ n: 3, times: 1 });
});
test('what comes back stands in one notice with what else comes in that moment', async () => {
  const { maya, box, id } = await begin(), browser = service.browser(), other = service.browser();
  old(box, 'Paper samples'); old(box, 'Cover', { from: OSCAR });
  await one.live(id);
  await on(maya, browser); await on(await second(), other, { says: 'that' });
  await sleep(maya, 'Paper samples', 2);
  const reminded = await answer(maya, id, 'Cover', 2);
  GATHER.ms = 300;
  pass(id, 2);
  await until(async () => (await rowOf(maya, 'Cover')).waits?.back);
  box.deliver({ from: OSCAR, subject: 'Brand new', at: one.now() });
  const [first] = await got(browser), [bare] = await got(other);
  expect(first!.said).toMatchObject({ title: '3 threads in your inbox', body: 'Oscar Lind, Nobody has answered yet, Bea Oduya' });
  expect([new Set(first!.said.threads).size, first!.said.back!.length, first!.said.back]).toEqual([3, 2, expect.arrayContaining([reminded])]);
  expect([bare!.said.title, bare!.said.body, bare!.said.threads.length, bare!.said.back!.length]).toEqual(['New mail', 'Open Email to read it.', 3, 2]);
  await quiet();
  expect([browser.got.length, other.got.length]).toEqual([1, 1]);
  // Nothing but what came back.
  const then = { do: 'snooze', until: one.now() + HOUR };
  await act(maya, 'Brand new', then); await act(maya, 'Paper samples', then);
  pass(id, 1);
  // Both came back in the same moment, so either name can stand first.
  expect((await got(browser, 2))[1]!.said).toMatchObject({ title: '2 threads are back', body: expect.stringMatching(/^(Oscar Lind, Bea Oduya|Bea Oduya, Oscar Lind)$/) });
});

test('only that there is mail: neither who nor what, and not that it is new', async () => {
  const { maya, box, id } = await begin(), browser = service.browser();
  old(box, 'The secret of the grey paper');
  await one.live(id);
  await on(maya, browser, { says: 'that' });
  await sleep(maya, 'The secret of the grey paper', 1);
  pass(id, 1);
  const [first] = await got(browser);
  expect([first!.said.title, first!.said.body, first!.said.tag]).toEqual(['Mail is back', 'Open Email to read it.', 'mail']);
  expect(first!.text).not.toMatch(/Bea|secret|grey/i);
});

test('in a shared mailbox a snooze comes back for all: each device hears of it as it was chosen there, and nobody who may not read it', async () => {
  const { maya, box, id } = await begin(), jonas = await one.signIn('u_jonas'), hanne = await one.signIn('u_hanne'), all = service.browser(), needs = service.browser(), none = service.browser();
  old(box, 'Paper samples');
  await one.live(id);
  one.connect('u_hanne', 'hanne@studio.example');
  one.share(id, 'u_jonas', 'read');
  await on(jonas, all); await on(await one.signIn('u_jonas', one.page()), needs, { which: 'needs' }); await on(hanne, none);
  await sleep(maya, 'Paper samples', 1);
  pass(id, 1);
  await got(all);
  await quiet();
  expect([said(all), needs.got, none.got]).toEqual([[['Bea Oduya', 'Paper samples']], [], []]);
});

test('in quiet hours it waits, and says nothing of what was put away by then', async () => {
  const { maya, box, id } = await begin(), browser = service.browser();
  for (const subject of ['Paper samples', 'Cover', 'Walls', 'Lunch']) old(box, subject);
  await one.live(id);
  const now = new Date(one.now()), hour = (plus: number) => `${String((now.getUTCHours() + plus + 24) % 24).padStart(2, '0')}:00`;
  await on(maya, browser, { quiet: { from: hour(-1), to: hour(5), zone: 'UTC' } });
  for (const subject of ['Paper samples', 'Cover', 'Walls']) await sleep(maya, subject, 1);
  await answer(maya, id, 'Lunch', 1);
  pass(id, 1);
  await until(async () => (await rowOf(maya, 'Lunch')).waits?.back && !(await rowOf(maya, 'Walls')).places.includes('snoozed'));
  await quiet();
  expect(browser.got).toEqual([]);
  await act(maya, 'Paper samples', { do: 'move', to: 'archive' });
  await sleep(maya, 'Cover', 48);
  await act(maya, 'Lunch', { do: 'remind', at: null });
  pass(id, 5);
  await got(browser);
  await quiet();
  expect(said(browser)).toEqual([['Bea Oduya', 'Walls']]);
});

test('a stop in the middle: it is told once, whether the server went off before or after', async () => {
  const { maya, box, id } = await begin(), browser = service.browser();
  old(box, 'Paper samples');
  await one.live(id);
  await on(maya, browser);
  GATHER.ms = GATHER.most = 5000;
  await sleep(maya, 'Paper samples', 1);
  pass(id, 1);
  await until(async () => !(await rowOf(maya, 'Paper samples')).places.includes('snoozed'));
  GATHER.ms = 60; GATHER.most = 400;
  await one.restart();
  await one.live(id);
  await got(browser);
  await one.restart();
  await one.live(id);
  await quiet();
  expect(said(browser)).toEqual([['Bea Oduya', 'Paper samples']]);
  // It was off when the hour came.
  const again = one.page(maya.session);
  again.server = maya.server;
  await sleep(again, 'Paper samples', 1);
  await one.restart(() => { one.clock.ahead += 5 * HOUR; });
  await one.live(id);
  await got(browser, 2);
});

test('after a restore nothing is said of what was over before, and what is still to come is told', async () => {
  const { maya, box, id } = await begin('labels', { path: place.path, config: { backups } }), files = filesIn(place.path), browser = service.browser();
  for (const subject of ['Paper samples', 'Cover', 'Walls', 'Lunch']) old(box, subject);
  await one.live(id);
  await on(maya, browser);
  await sleep(maya, 'Paper samples', 1); await sleep(maya, 'Walls', 8);
  await answer(maya, id, 'Cover', 1); await answer(maya, id, 'Lunch', 8);
  await one.deps.backup.run();
  pass(id, 2);
  await got(browser);
  await until(() => new Set(browser.got.flatMap((it) => it.said.threads)).size === 2, 'not both came back');
  const before = browser.got.length;
  await one.restart(() => { restore(files, join(backups, readdirSync(backups).filter((name) => name.endsWith('.backup')).at(-1)!), () => {}, one.now()); });
  const again = await one.signIn('u_maya');
  await on(again, browser);
  await one.live(id);
  // They come back into the list once more, and quietly.
  await until(async () => (await rowOf(again, 'Cover')).waits?.back && !(await rowOf(again, 'Paper samples')).places.includes('snoozed'), 'they are not back in the list');
  await quiet();
  expect(browser.got.length).toBe(before);
  pass(id, 8);
  await until(() => new Set(browser.got.slice(before).flatMap((it) => it.said.threads)).size === 2, 'what was still to come is not told');
});

test('the notice goes when the thread is put away on another device, and not because it was read before', async () => {
  const { maya, box, id } = await begin(), browser = service.browser();
  old(box, 'Paper samples'); old(box, 'Cover');
  await one.live(id);
  await on(maya, browser, { clears: true });
  const thread = await sleep(maya, 'Paper samples', 1);
  pass(id, 1);
  await got(browser);
  one.deps.inside.emit('said');
  await quiet();
  expect(browser.got.length).toBe(1);
  await sleep(maya, 'Paper samples', 3);
  expect((await got(browser, 2))[1]!.said).toMatchObject({ clear: [thread] });
  await answer(maya, id, 'Cover', 1);
  pass(id, 1);
  const [, , third] = await got(browser, 3);
  expect(third!.said.title).toBe('Nobody has answered yet');
  await act(maya, 'Cover', { do: 'move', to: 'archive' });
  expect((await got(browser, 4))[3]!.said).toMatchObject({ clear: third!.said.threads });
});
