import { afterEach, beforeEach, expect, test } from 'vitest';
import { newMail } from '../../test/help/store.ts';
import { Page, rig, type Rig } from '../../test/help/server.ts';
import { Event } from '../../shared/events.ts';
import { HEARTBEAT, KEPT } from './index.ts';

let one: Rig, maya: Page, jonas: Page, mailbox: string, from: number;
beforeEach(async () => {
  one = await rig();
  maya = await one.signIn('u_maya');
  jonas = await one.signIn('u_jonas');
  mailbox = one.connect('u_maya', 'maya@studio.example').id;
  from = (await maya.ask('me')).body.event;
});
afterEach(async () => { await one.stop(); });
const gone = (id: string, to: Parameters<Rig['deps']['events']['say']>[1] = { mailbox }) => one.deps.events.say({ is: 'draft-gone', id }, to);
const id = (heard: Awaited<ReturnType<Awaited<ReturnType<Page['listen']>>['next']>>) => (heard?.event as { id?: string } | undefined)?.id;

test('events come in order with rising numbers, and a page that comes back gets the rest', async () => {
  const stream = await maya.listen(from);
  for (const name of ['a', 'b', 'c']) gone(name);
  const heard = [await stream.next(), await stream.next(), await stream.next()];
  expect(heard.map(id)).toEqual(['a', 'b', 'c']);
  expect(heard[0]!.n).toBeGreaterThan(from);
  expect(heard[1]!.n).toBeGreaterThan(heard[0]!.n);
  await stream.stop();
  gone('d');
  const back = await maya.listen(heard[1]!.n);
  expect([id(await back.next()), id(await back.next())]).toEqual(['c', 'd']);
  await one.restart();
  const later = await one.page(maya.session).listen(heard[2]!.n);
  expect(id(await later.next())).toBe('d');
});

test('a person hears only of mailboxes they may open, asked at the moment of sending', async () => {
  const stream = await jonas.listen(from);
  gone('before');
  gone('mark', { person: one.person('u_jonas') });
  expect(id(await stream.next())).toBe('mark');
  one.share(mailbox, 'u_jonas', 'read');
  gone('shared');
  expect(id(await stream.next())).toBe('shared');
  await stream.stop();
  // Said while they had access, asked for when they no longer do.
  gone('late');
  one.store.db.prepare('DELETE FROM access').run();
  gone('mine', { person: one.person('u_jonas') });
  const back = await jonas.listen(from);
  expect([id(await back.next()), id(await back.next())]).toEqual(['mark', 'mine']);
});

test('what is for one person goes to them alone, also in a shared mailbox', async () => {
  one.share(mailbox, 'u_jonas', 'manage');
  gone('for Maya', { mailbox, person: one.person('u_maya') });
  gone('for both');
  const [first, second] = [await maya.listen(from), await jonas.listen(from)];
  expect([id(await first.next()), id(await first.next()), id(await second.next())]).toEqual(['for Maya', 'for both', 'for both']);
});

test('rows are made for each reader, and a shared mailbox is `mine` only for the one who connected it', async () => {
  one.share(mailbox, 'u_jonas', 'reply');
  const file = one.store.mail(mailbox), changed = file.put([newMail({ ref: 'x', from: { name: 'Hanne Vik', email: 'hanne@studio.example' } })]);
  one.store.db.prepare("INSERT INTO drafts (id, person, mailbox, key, thread, body, revision, saved_at, started_at) VALUES ('d_1', ?, ?, 'k', ?, '{}', 1, 1, 1)").run(one.person('u_jonas'), mailbox, changed.threads[0]);
  file.refresh(changed.threads);
  one.deps.events.say({ is: 'threads', rows: changed.threads.map((thread) => file.row(thread)!), gone: [], arrived: changed.arrived }, { mailbox });
  one.deps.events.say({ is: 'mailbox', mailbox: one.store.mailboxFor(one.person('u_maya'), mailbox)! }, { mailbox });
  for (const [page, draft, mine] of [[maya, null, true], [jonas, 'd_1', false]] as const) {
    const stream = await page.listen(from), [rows, box] = [(await stream.next())!.event, (await stream.next())!.event];
    expect(Event.parse(rows)).toEqual(rows);
    expect(rows).toMatchObject({ is: 'threads', rows: [{ draft, people: [{ team: true, me: false }] }], arrived: changed.threads });
    expect(box).toMatchObject({ is: 'mailbox', mailbox: { mine } });
  }
});

test('a guest is told of nobody else in the team', async () => {
  const gil = await one.signIn('u_gil');
  one.share(mailbox, 'u_gil', 'read');
  const file = one.store.mail(mailbox), changed = file.put([newMail({ ref: 'x', from: { name: 'Hanne Vik', email: 'hanne@studio.example' } }), newMail({ ref: 'y', from: { name: 'Gil Sousa', email: 'gil@outside.example' } })]);
  one.deps.events.say({ is: 'threads', rows: changed.threads.map((thread) => file.row(thread)!), gone: [], arrived: [] }, { mailbox });
  const team = async (page: Page) => {
    const heard = (await (await page.listen(from)).next())!.event as Extract<Event, { is: 'threads' }>, listed = (await page.ask('threads', { in: { where: 'inbox' } })).body.threads as typeof heard.rows;
    return [heard.rows, listed].map((rows) => rows.flatMap((row) => row.people).filter((person) => person.team).map((person) => person.name).sort());
  };
  expect([await team(maya), await team(gil)]).toEqual([[['Gil Sousa', 'Hanne Vik'], ['Gil Sousa', 'Hanne Vik']], [['Gil Sousa'], ['Gil Sousa']]]);
});

test('a point that is no longer kept, or that never was, means start again', async () => {
  gone('a');
  gone('b');
  one.store.db.prepare("DELETE FROM events WHERE n = (SELECT min(n) FROM events)").run();
  for (const after of [from, one.deps.events.newest() + 1000]) {
    const stream = await maya.listen(after), first = await stream.next();
    expect(first).toEqual({ n: one.deps.events.newest(), event: { is: 'start-again' } });
    gone('next');
    expect(id(await stream.next())).toBe('next');
    await stream.stop();
  }
});

test('only so much is kept', () => {
  const { db } = one.store, add = db.prepare("INSERT INTO events (workspace, at, event) VALUES ('w_studio', ?, '{}')");
  db.transaction(() => { for (let i = 0; i < KEPT.events + 500; i++) add.run(one.now()); })();
  for (let i = 0; i < 200; i++) gone(String(i));
  expect(db.prepare('SELECT count(*) AS n FROM events').get()).toEqual({ n: KEPT.events });
});

test('nothing is kept ready for a page that does not read, and it gets the rest when it reads again', async () => {
  one.share(mailbox, 'u_jonas', 'read');
  const open = async (page: Page) => (await fetch(`${page.base}/api/events?after=${from}`, { headers: { Authorization: `Bearer ${page.session}` } })).body!.pipeThrough(new TextDecoderStream()).getReader();
  const [owner, guest] = [await open(maya), await open(jonas)], count = 400, big = 'x'.repeat(100_000);
  await Promise.all([owner.read(), guest.read()]);
  // 40 MB in four batches: far more than fits on the line.
  for (let i = 0; i < count; i++) { gone(`e${i} ${big}`); if (i % 50 === 0) await new Promise((done) => setTimeout(done, 1)); }
  await new Promise((done) => setTimeout(done, 200));
  // Access is asked for when a batch is read from the file. Had the server kept a queue, everything in it would still come.
  one.store.db.prepare('DELETE FROM access').run();
  for (const name of ['u_maya', 'u_jonas']) gone('the end', { person: one.person(name) });
  const read = async (reader: Awaited<ReturnType<typeof open>>) => {
    let found = 0, rest = '';
    while (!rest.includes('"the end"')) { rest += (await reader.read()).value; found += rest.split('"id":"e').length - 1; rest = rest.slice(rest.lastIndexOf('"id":"e') + 7).slice(-200); }
    await reader.cancel();
    return found;
  };
  const [all, some] = await Promise.all([read(owner), read(guest)]);
  expect(all).toBe(count);
  expect(some).toBeLessThanOrEqual(300);
});

test('the stream ends with the session and leaves nothing behind', async () => {
  const stream = await maya.listen(from);
  await maya.ask('signOut');
  expect(await stream.next()).toMatchObject({ event: { is: 'signed-out', why: 'ended' } });
  expect(await stream.next()).toBeNull();
  // The devices are told by a part that listens all the time.
  const always = one.deps.inside.listenerCount('said'), theirs = one.store.db.prepare("SELECT s.id FROM sessions s JOIN people p ON p.id = s.person WHERE p.person = 'u_jonas'").pluck().all() as string[];
  expect(one.deps.events.hears(theirs)).toBe(false);
  const other = await jonas.listen(from);
  await new Promise((done) => setTimeout(done, 50));
  expect([one.deps.inside.listenerCount('said'), one.deps.events.hears(theirs)]).toEqual([always + 1, true]);
  await other.stop();
  await expect.poll(() => one.deps.inside.listenerCount('said')).toBe(always);
  expect(one.deps.events.hears(theirs)).toBe(false);
});

test('a quiet stream shows that it is alive', async () => {
  const usual = HEARTBEAT.ms;
  HEARTBEAT.ms = 40;
  const answer = await fetch(`${maya.base}/api/events?after=${from}`, { headers: { Authorization: `Bearer ${maya.session}` } }), reader = answer.body!.pipeThrough(new TextDecoderStream()).getReader();
  let text = '';
  while (text.split('still here').length < 3) text += (await reader.read()).value;
  HEARTBEAT.ms = usual;
  await reader.cancel();
  expect(answer.headers.get('content-type')).toBe('text/event-stream');
  expect(text.replace(/: (hello|still here)\n\n/g, '')).toBe('');
});
