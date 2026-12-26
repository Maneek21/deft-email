/** The devices of a person, and notices that go again when their mail was read. */
import { describe, expect, test } from 'vitest';
import { until, type Page } from '../../test/help/server.ts';
import { DEVICES } from './devices.ts';
import { GATHER } from './notices.ts';
import { begin, second, start, on, quiet, got, devices, world, service, one, BEA, OSCAR, MINUTE } from './test/start.ts';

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

  test('one that was ended does not come back by itself, not with another address and not with another sign-in. Whoever switches it on brings it back', async () => {
    const { maya } = await begin(), browser = service.browser(), fresh = service.browser(), { body } = await on(maya, browser);
    // The browser got another address, and nobody has ended anything.
    expect((await on(maya, fresh, { before: browser.endpoint })).body.id).toBe(body.id);
    expect((await maya.ask('dropDevice', { params: { id: body.id } })).status).toBe(200);
    for (const page of [maya, await second()]) expect((await on(page, service.browser(), { before: fresh.endpoint })).body.error).toMatchObject({ code: 'ended' });
    expect(await devices(maya)).toEqual([]);
    expect((await on(maya, fresh)).status).toBe(200);
    expect((await on(maya, service.browser(), { before: fresh.endpoint })).status).toBe(200);
  });

  test('one that comes back with another sign-in and another address is still the same', async () => {
    const { maya } = await begin(), browser = service.browser(), { body } = await on(maya, browser), again = await second();
    expect((await on(again, service.browser(), { before: browser.endpoint })).body.id).toBe(body.id);
    expect((await devices(again)).map((it) => it.here)).toEqual([true]);
  });

  test('one that is ended while the server still looks at its new address stays ended', async () => {
    const { maya } = await begin(), browser = service.browser(), { body } = await on(maya, browser), push = one.deps.config.push!, look = push.lookup!;
    let go = () => {};
    const asked = new Promise<void>((seen) => { push.lookup = async (host) => { seen(); await new Promise<void>((on) => { go = on; }); return look(host); }; });
    try {
      const back = on(maya, service.browser(), { before: browser.endpoint });
      await asked;
      expect((await maya.ask('dropDevice', { params: { id: body.id } })).status).toBe(200);
      go();
      expect((await back).body.error).toMatchObject({ code: 'ended' });
    } finally { push.lookup = look; }
    expect(await devices(maya)).toEqual([]);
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
  test('not when a new one takes its place in the same moment', async () => {
    const { maya, box, id } = await begin('folders'), browser = service.browser();
    await one.live(id);
    await on(maya, browser, { says: 'that', clears: true });
    const ref = box.deliver({ from: BEA, subject: 'One' });
    await got(browser);
    GATHER.ms = 500;
    const next = box.deliver({ from: BEA, subject: 'Two' });
    box.elsewhere(ref, { unread: false });
    await until(() => one.store.mail(id).byRef(next) && !one.store.mail(id).byRef(ref)!.unread);
    await got(browser, 2);
    await quiet(1200);
    expect(browser.got.map((it) => it.said.tag)).toEqual(['mail', 'mail']);
  });
  test('later, when the push service wants time or there are more than fit into one push', async () => {
    const { maya, id } = await begin(), browser = service.browser();
    await one.live(id);
    const { body } = await on(maya, browser, { clears: true }), put = one.store.db.prepare("INSERT INTO push_mail (device, same, mail, mailbox, at, state, notice) VALUES (?, ?, ?, ?, ?, 'told', ?)"), all = Array.from({ length: 45 }, (_, n) => `notice ${n}`);
    for (const [n, name] of all.entries()) put.run(body.id, name, name, id, one.now() + n, name);
    Object.assign(service.behaviour, { status: 429, more: { 'retry-after': '1' } });
    one.deps.inside.emit('said');
    await until(() => service.asked.length === 1);
    await quiet();
    // It is not asked again before its time.
    one.deps.inside.emit('said');
    await quiet();
    expect(service.asked.length).toBe(1);
    Object.assign(service.behaviour, { status: 201, more: {} });
    one.clock.ahead += 2 * MINUTE;
    for (const n of [1, 2]) { one.deps.inside.emit('said'); await got(browser, n); }
    expect(browser.got.map((it) => it.said.clear.length)).toEqual([40, 5]);
    expect(new Set(browser.got.flatMap((it) => it.said.clear as string[]))).toEqual(new Set(all));
    // Only the last one left nothing there, and the one that was not taken does not count.
    await until(() => (JSON.parse(one.store.db.prepare('SELECT cleared FROM push_devices').pluck().get() as string) as number[]).length === 1);
  });
  test('also when more than two hundred mails that came after it are still unread', async () => {
    const { maya, box, id } = await begin('folders'), browser = service.browser();
    await one.live(id);
    await on(maya, browser, { clears: true });
    const ref = box.deliver({ from: BEA, subject: 'The first' }), [first] = await got(browser);
    Object.assign(GATHER, { ms: 500, most: 8000 });
    for (let n = 1; n <= 205; n++) box.deliver({ from: OSCAR, subject: `No. ${n}`, messageId: `no-${n}@made-up.example` });
    expect((await got(browser, 2))[1]!.said.title).toBe('205 new threads');
    Object.assign(GATHER, { ms: 60, most: 400 });
    box.elsewhere(ref, { unread: false });
    expect((await got(browser, 3))[2]!.said.clear).toEqual([first!.said.tag]);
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
