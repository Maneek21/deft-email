/** What becomes of the address of a browser, and of a push whose end nobody knows. */
import { describe, expect, test } from 'vitest';
import { until } from '../../test/help/server.ts';
import { PATIENCE } from './door.ts';
import { GATHER } from './notices.ts';
import { choice, begin, second, start, on, quiet, got, devices, rows, world, service, one, BEA, OSCAR, MINUTE } from './test/start.ts';

world();

describe('the address of a browser', () => {
  test('is refused when it is no address of a push service', async () => {
    const { maya } = await begin(), { keys } = service.browser(), say = async (endpoint: string, with_ = keys) => { const { body, status } = await maya.ask('addDevice', { in: { name: 'x', endpoint, keys: with_, clears: false, ...choice() } }); return status === 200 ? 'taken' : body.error.code; };
    for (const wrong of ['http://mail.example/a', 'https://127.0.0.1/a', 'https://localhost/a', `https://inside.example:${service.port}/a`, 'https://mail.example:22/a', 'nonsense']) expect([wrong, await say(wrong)]).toEqual([wrong, 'bad-address']);
    expect(await say(`https://mail.example:${service.port}/a`, { p256dh: 'x', auth: 'y' })).toBe('bad-address');
    expect(await say(`https://nowhere.invalid:${service.port}/a`)).toBe('not-now');
    expect(rows()).toBe(0);
  });

  test('is thrown away when the push service calls it gone, or leads inside by now', async () => {
    const { maya, box, id } = await begin(), other = await second(), gone = service.browser(), moved = service.browser();
    await one.live(id);
    await on(maya, gone); await on(other, { ...moved, endpoint: moved.endpoint.replace('mail.example', 'mail.example') });
    service.forget(gone);
    box.deliver({ subject: 'Anybody there?' });
    await got(moved);
    await until(async () => (await devices(other)).length === 1, 'it is still here');
    const config = one.config.push!, lookup = config.lookup;
    config.lookup = async () => [{ address: '192.168.0.7', family: 4 }]; config.allowPrivate = [];
    try { box.deliver({ subject: 'And now?' }); await until(() => rows() === 0, 'the address is still here'); } finally { config.lookup = lookup; config.allowPrivate = ['mail.example']; }
    expect(moved.got.length).toBe(1);
  });

  test('a push service that is busy is asked again later, for the same mail and what came since, and only once', async () => {
    const { maya, box, id } = await begin(), browser = service.browser();
    await one.live(id);
    await on(maya, browser);
    Object.assign(service.behaviour, { status: 429, more: { 'Retry-After': '600' } });
    box.deliver({ from: BEA, subject: 'One' });
    await until(() => service.asked.length === 1);
    await quiet();
    box.deliver({ from: OSCAR, subject: 'Two' });
    await quiet();
    expect(service.asked.length).toBe(1);
    Object.assign(service.behaviour, { status: 201, more: {} });
    one.clock.ahead += 11 * MINUTE;
    one.deps.inside.emit('said');
    expect((await got(browser))[0]!.said).toMatchObject({ title: '2 new threads' });
    await quiet();
    expect([browser.got.length, service.asked.length]).toEqual([1, 2]);
  });

  test('one that says no again and again is thrown away', async () => {
    const { maya, box, id } = await begin(), browser = service.browser();
    await one.live(id);
    await on(maya, browser);
    service.behaviour.status = 403;
    for (let n = 1; n <= 3; n++) { expect(rows()).toBe(1); box.deliver({ subject: `No ${n}` }); await until(() => service.asked.length === n); }
    await until(() => rows() === 0, 'it is still here');
  });

  test('what left without an answer, or when the server stopped, is not said twice', async () => {
    const { maya, box, id } = await begin(), browser = service.browser();
    await one.live(id);
    await on(maya, browser);
    PATIENCE.ms = 200;
    service.behaviour.silent = true;
    box.deliver({ subject: 'Did it come?' });
    await until(() => service.asked.length === 1);
    await quiet();
    PATIENCE.ms = 5000;
    box.deliver({ subject: 'And this?' });
    await until(() => service.asked.length === 2);
    // The server goes down while it waits for the answer, and nothing is written after this.
    one.store.db.exec('CREATE TEMP TRIGGER down BEFORE UPDATE ON push_mail BEGIN SELECT RAISE(IGNORE); END');
    expect(one.store.db.prepare('SELECT state FROM push_mail ORDER BY at').pluck().all()).toEqual(['told', 'going']);
    await one.restart(() => { service.behaviour.silent = false; });
    await one.live(id);
    await quiet();
    expect(service.asked.length).toBe(2);
    // The device is still known, and the next one comes.
    box.deliver({ subject: 'The next' });
    expect((await got(browser))[0]!.said.body).toBe('The next');
  });

  test('mail that waited for its moment when the server stopped is said after the start', async () => {
    const { maya, box, id } = await begin(), browser = service.browser();
    await one.live(id);
    await on(maya, browser);
    GATHER.ms = 60_000; GATHER.most = 60_000;
    try { const ref = box.deliver({ subject: 'Just before' }); await until(() => one.store.mail(id).byRef(ref)); await until(() => one.store.db.prepare('SELECT 1 FROM push_mail').get()); await one.restart(() => { GATHER.ms = 60; GATHER.most = 400; }); }
    finally { GATHER.ms = 60; GATHER.most = 400; }
    expect((await got(browser))[0]!.said.body).toBe('Just before');
  });
});
