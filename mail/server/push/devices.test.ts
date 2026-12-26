/** The devices of a person, and notices that go again when their mail was read. */
import { describe, expect, test } from 'vitest';
import { until, type Page } from '../../test/help/server.ts';
import { DEVICES } from './devices.ts';
import { begin, second, start, on, quiet, got, devices, world, service, one, BEA } from './test/start.ts';

world();

describe('devices', () => {
  test(`${DEVICES} for each person, and the same browser stays the same one`, async () => {
    const { maya } = await begin(), first = service.browser(), { body } = await on(maya, first);
    expect((await on(maya, first, { says: 'that' })).body).toMatchObject({ id: body.id, says: 'that' });
    // The browser got another address from its push service.
    const fresh = service.browser();
    expect((await on(maya, fresh)).body.id).toBe(body.id);
    const pages: Page[] = [];
    for (let n = 1; n < DEVICES; n++) { const page = await second(); pages.push(page); expect((await on(page, service.browser(`Device ${n}`))).status).toBe(200); }
    const one_more = await second(), last = service.browser();
    expect((await on(one_more, last)).body.error).toMatchObject({ code: 'many-devices', text: 'You have 10 devices already.' });
    // Any of them can be ended from any of them.
    expect((await one_more.ask('dropDevice', { params: { id: body.id } })).status).toBe(200);
    expect((await on(one_more, last)).status).toBe(200);
    expect((await devices(pages[0]!)).map((it) => [it.name, it.here])).toEqual([...pages.map((_, i) => [`Device ${i + 1}`, i === 0]), ['Chrome on Windows', false]]);
    // Those of somebody else do not count.
    const jonas = await one.signIn('u_jonas'), { id } = one.connect('u_jonas', 'jonas@studio.example');
    expect([typeof id, (await on(jonas, service.browser())).status]).toEqual(['string', 200]);
  });

  test('a browser speaks to one person: whoever switches it on there takes it over', async () => {
    const { maya, box, id } = await begin(), browser = service.browser(), jonas = await one.signIn('u_jonas'), his = one.connect('u_jonas', 'jonas@studio.example');
    await one.live(id); await one.live(his.id);
    await on(maya, browser);
    await on(jonas, browser);
    expect([await devices(maya), (await devices(jonas)).length]).toEqual([[], 1]);
    box.deliver({ subject: 'For Maya' }); his.box.deliver({ subject: 'For Jonas' });
    await got(browser);
    await quiet();
    expect(browser.got.map((it) => it.said.body)).toEqual(['For Jonas']);
  });

  test('without a mailbox there is nothing to tell, and what is chosen counts for the next mail', async () => {
    await start();
    const maya = await one.signIn('u_maya'), browser = service.browser();
    expect((await on(maya, browser)).body.error.code).toBe('no-mailbox');
    const { box, id } = one.connect('u_maya', 'maya@studio.example');
    await one.live(id);
    const { body } = await on(maya, browser);
    expect((await maya.ask('changeDevice', { params: { id: body.id }, in: { says: 'that', quiet: { from: '22:00', to: '07:00', zone: 'UTC' } } })).body).toMatchObject({ says: 'that', which: 'all', quiet: { from: '22:00' } });
    expect((await maya.ask('changeDevice', { params: { id: body.id }, in: { quiet: null } })).body).toMatchObject({ says: 'that', quiet: null });
    box.deliver({ from: BEA, subject: 'Hello' });
    expect((await got(browser))[0]!.said.title).toBe('New mail');
  });
});

describe('a notice goes when its mail was read', () => {
  const read = async (page: Page, thread: string) => { const { body } = await page.ask('thread', { params: { id: thread } }); await page.ask('act', { in: { id: crypto.randomUUID(), threads: [{ id: thread, seen: body.version }], do: 'read', read: true } }); };
  test('on every device whose browser lets a push do that, and a notice for several goes with the last of them', async () => {
    const { maya, box, id } = await begin(), other = await second(), lets = service.browser(), not = service.browser('Safari on iPhone');
    await one.live(id);
    await on(maya, lets, { clears: true }); await on(other, not);
    for (const subject of ['One', 'Two']) box.deliver({ from: BEA, subject });
    const [first] = await got(lets), { threads, tag } = first!.said as { threads: string[]; tag: string };
    await got(not);
    await read(other, threads[0]!);
    await quiet();
    expect(lets.got.length).toBe(1);
    await read(other, threads[1]!);
    expect((await got(lets, 2))[1]!.said).toEqual({ clear: [tag], needs: expect.any(Number) as number });
    // It takes the place of the notice when the device was off.
    expect(lets.got[1]!.headers.topic).toBe(first!.headers.topic);
    await quiet();
    expect([lets.got.length, not.got.length]).toEqual([2, 1]);
  });
  test('also when it was read or moved in another program. A page that is open there does it itself', async () => {
    const { maya, box, id } = await begin('folders'), browser = service.browser();
    await one.live(id);
    await on(maya, browser, { clears: true });
    const ref = box.deliver({ from: BEA, subject: 'One' });
    await got(browser);
    box.elsewhere(ref, { place: 'archive' });
    expect((await got(browser, 2))[1]!.said.clear).toEqual([browser.got[0]!.said.tag]);
    const next = box.deliver({ from: BEA, subject: 'Two' });
    await got(browser, 3);
    const stream = await maya.listen(one.deps.events.newest());
    await until(() => one.deps.events.hears(one.store.db.prepare('SELECT id FROM sessions').pluck().all() as string[]));
    box.elsewhere(next, { unread: false });
    await quiet();
    await stream.stop();
    expect(browser.got.length).toBe(3);
  });
  test('only a few times a day when nothing else stands there: the browser would say something of its own', async () => {
    const { maya, box, id } = await begin(), browser = service.browser();
    await one.live(id);
    await on(maya, browser, { clears: true });
    const cleared = () => browser.got.filter((it) => it.said.clear).length;
    for (let n = 0; n < 6; n++) {
      const told = browser.got.length, ref = box.deliver({ subject: `Mail ${n}` });
      await got(browser, told + 1);
      box.elsewhere(ref, { unread: false });
      await until(() => !one.store.mail(id).byRef(ref)!.unread);
      await quiet(250);
    }
    expect(cleared()).toBe(4);
    // With another one beside it there is something to show.
    let told = browser.got.length;
    box.deliver({ subject: 'It stays' });
    await got(browser, ++told);
    const ref = box.deliver({ subject: 'It goes' });
    await got(browser, ++told);
    box.elsewhere(ref, { unread: false });
    await got(browser, ++told);
    expect(cleared()).toBe(5);
  });
});
