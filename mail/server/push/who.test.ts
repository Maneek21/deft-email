/** Who hears of new mail, and when that is over. */
import { describe, expect, test } from 'vitest';
import { until } from '../../test/help/server.ts';
import { choice, begin, second, on, quiet, got, devices, rows, world, service, one, MINUTE, DAY } from './test/start.ts';

world();

describe('who may hear of it', () => {
  test('a sign-out ends it at once, and the address is thrown away. The other devices go on', async () => {
    const { maya, box, id } = await begin(), here = service.browser(), there = service.browser(), other = await second();
    await one.live(id);
    await on(maya, here); await on(other, there);
    expect((await maya.ask('signOut')).status).toBe(200);
    expect((await devices(other)).map((it) => [it.name, it.here])).toEqual([['Chrome on Windows', true]]);
    box.deliver({ subject: 'After that' });
    await got(there);
    await quiet();
    expect(here.got).toEqual([]);
  });

  test('a session that has run out, though notices came until then', async () => {
    const { maya, box, id } = await begin(), browser = service.browser();
    await one.live(id);
    await on(maya, browser);
    for (let day = 0; day < 3; day++) { one.clock.ahead += 9 * DAY; await second(); box.deliver({ subject: `Day ${day}`, at: one.now() }); await got(browser, day + 1); }
    // Thirty days after its last use by a person it is over. That something was sent to it is no use.
    one.clock.ahead += 4 * DAY;
    await second();
    box.deliver({ subject: 'Too late', at: one.now() });
    await until(() => rows() === 0, 'the address is still here');
    await quiet();
    expect(browser.got.length).toBe(3);
  });

  test('one more permission of Deft gives another session, and the device stays. The sign-out of that one ends it', async () => {
    const { maya, box, id } = await begin(), browser = service.browser();
    await one.live(id);
    await on(maya, browser);
    await one.signIn('u_maya', maya, 'files');
    expect((await devices(maya)).map((it) => it.here)).toEqual([true]);
    box.deliver({ subject: 'Still here' });
    await got(browser);
    await maya.ask('signOut');
    expect(rows()).toBe(0);
  });

  test('somebody whom Deft has taken out hears nothing more, also when that is found out only by asking', async () => {
    const { maya, box, id } = await begin(), browser = service.browser();
    await one.signIn('u_jonas');
    await one.live(id);
    await on(maya, browser);
    one.share(id, 'u_jonas', 'read');
    one.deft.remove('u_maya');
    one.clock.ahead += 6 * MINUTE;
    box.deliver({ subject: 'Not for her', at: one.now() });
    one.deps.inside.emit('check', id);
    await until(() => rows() === 0, 'the address is still here');
    await quiet();
    expect(browser.got).toEqual([]);
  });

  test('a mailbox that was shared and is taken away: nothing of it is said any more. With the last one the address goes', async () => {
    const { box, id, maya } = await begin(), jonas = await one.signIn('u_jonas'), browser = service.browser(), own = one.connect('u_jonas', 'jonas@studio.example');
    await one.live(id); await one.live(own.id);
    one.share(id, 'u_jonas', 'read');
    await on(jonas, browser);
    box.deliver({ subject: 'For both of us' });
    await got(browser);
    const { list } = (await maya.ask('access', { params: { id } })).body;
    expect((await maya.ask('setAccess', { params: { id }, in: { people: [], from: list } })).status).toBe(200);
    box.deliver({ subject: 'For Maya alone' }); own.box.deliver({ subject: 'For Jonas' });
    await got(browser, 2);
    await quiet();
    expect(browser.got.map((it) => it.said.body)).toEqual(['For both of us', 'For Jonas']);
    expect((await jonas.ask('removeMailbox', { params: { id: own.id } })).status).toBe(200);
    expect(rows()).toBe(0);
  });

  test('a mailbox that was shared and is taken away: the notice goes, and no other one speaks of it', async () => {
    const { box, id, maya } = await begin(), jonas = await one.signIn('u_jonas'), other = await one.signIn('u_jonas', one.page()), lets = service.browser(), not = service.browser(), own = one.connect('u_jonas', 'jonas@studio.example');
    await one.live(id); await one.live(own.id);
    one.share(id, 'u_jonas', 'read');
    await on(jonas, lets, { says: 'that', clears: true }); await on(other, not, { says: 'that' });
    box.deliver({ subject: 'For both of us' });
    await got(lets); await got(not);
    const { list } = (await maya.ask('access', { params: { id } })).body;
    expect((await maya.ask('setAccess', { params: { id }, in: { people: [], from: list } })).status).toBe(200);
    one.deps.inside.emit('said');
    expect((await got(lets, 2))[1]!.said.clear).toEqual(['mail']);
    own.box.deliver({ subject: 'For Jonas' });
    const [thread] = [(await got(not, 2))[1]!.said.threads, (await got(lets, 3))[2]!.said.threads].map((all: string[]) => { expect(all.length).toBe(1); return all[0]; });
    expect(one.store.mail(own.id).row(thread!)?.subject).toBe('For Jonas');
  });

  test('somebody whom Deft has taken out hears nothing more, also not that a notice goes', async () => {
    const { maya, box, id } = await begin('folders'), browser = service.browser();
    await one.signIn('u_jonas');
    await one.live(id);
    await on(maya, browser, { clears: true });
    const ref = box.deliver({ subject: 'Told' });
    await got(browser);
    one.share(id, 'u_jonas', 'read');
    one.deft.remove('u_maya');
    one.clock.ahead += 6 * MINUTE;
    box.elsewhere(ref, { unread: false });
    one.deps.inside.emit('check', id);
    await until(() => rows() === 0, 'the address is still here');
    await quiet();
    expect(browser.got.length).toBe(1);
  });

  test('it is asked right before it leaves: whoever loses the mailbox or signs out while the name is looked up gets nothing', async () => {
    let wait: (() => void) | null = null, held: (() => void) | null = null;
    const slow = { push: { ...service.config.push, lookup: async (host: string) => { if (held) await new Promise<void>((go) => { wait = go; held!(); }); return service.config.push.lookup(host); } } };
    const { maya, box, id } = await begin('labels', { config: slow }), jonas = await one.signIn('u_jonas'), browser = service.browser(), hers = service.browser(), own = one.connect('u_jonas', 'jonas@studio.example');
    await one.live(id); await one.live(own.id);
    one.share(id, 'u_jonas', 'read');
    await on(jonas, browser);
    let asked = new Promise<void>((go) => { held = go; });
    box.deliver({ subject: 'Not any more' });
    await asked;
    one.store.db.prepare('DELETE FROM access WHERE mailbox = ?').run(id);
    held = null; wait!();
    await quiet();
    await on(maya, hers);
    asked = new Promise<void>((go) => { held = go; });
    box.deliver({ subject: 'She is gone' });
    await asked;
    await maya.ask('signOut');
    held = null; wait!();
    await quiet();
    expect([browser.got, hers.got, service.asked]).toEqual([[], [], []]);
    // The same while it is being switched on.
    const again = await one.signIn('u_maya');
    asked = new Promise<void>((go) => { held = go; });
    const switched = on(again, hers);
    await asked;
    await again.ask('signOut');
    held = null; wait!();
    expect([(await switched).status, rows()]).toEqual([401, 1]);
  });

  test('without an answer of Deft it waits, and then goes', async () => {
    const { maya, box, id } = await begin(), browser = service.browser();
    await one.live(id);
    await on(maya, browser);
    box.deliver({ subject: 'It waits', at: one.now() });
    await until(() => one.store.db.prepare('SELECT 1 FROM push_mail').get());
    one.deft.behaviour.status = 503;
    one.clock.ahead += 6 * MINUTE;
    await quiet();
    expect(browser.got).toEqual([]);
    one.deft.behaviour.status = null;
    one.clock.ahead += MINUTE;
    one.deps.inside.emit('said');
    await got(browser);
  });

  test('no address and no key of a browser is given to anybody, and an agent sees nothing of it', async () => {
    const { maya, id } = await begin(), jonas = await one.signIn('u_jonas'), browser = service.browser();
    const { body } = await on(maya, browser), told = [body, await devices(maya), (await maya.ask('me')).body, (await maya.ask('changeDevice', { params: { id: body.id }, in: { says: 'that' } })).body, one.lines];
    for (const secret of [browser.endpoint, new URL(browser.endpoint).pathname, browser.keys.auth, browser.keys.p256dh]) expect(JSON.stringify(told)).not.toContain(secret);
    expect(await devices(jonas)).toEqual([]);
    for (const [name, asking] of [['changeDevice', { params: { id: body.id }, in: { says: 'who' } }], ['dropDevice', { params: { id: body.id } }]] as const) expect((await jonas.ask(name, asking)).body.error.code).toBe('not-found');
    const agent = one.inside(one.agent('u_maya', ['read', 'file', 'draft'], [id]).key);
    agent.server = maya.server;
    for (const [name, asking] of [['devices', {}], ['deviceKey', {}], ['addDevice', { in: { name: 'x', endpoint: browser.endpoint, keys: browser.keys, clears: false, ...choice() } }], ['dropDevice', { params: { id: body.id } }]] as const) expect([name, (await agent.ask(name, asking)).body.error.code]).toEqual([name, 'not-allowed']);
    // Nor do they lie in the open where the file is.
    const kept = one.store.db.prepare('SELECT * FROM push_devices').get() as Record<string, unknown>, meta = one.store.db.prepare("SELECT value FROM meta WHERE key = 'push keys'").pluck().get() as string | undefined;
    expect(JSON.stringify(Object.values(kept).map(String))).not.toContain(browser.keys.auth);
    expect(meta).toBeUndefined();
    const { key } = (await maya.ask('deviceKey')).body;
    expect(Buffer.from(one.store.meta('push keys')!, 'base64').toString('latin1')).not.toContain(key);
    expect((await maya.ask('deviceKey')).body.key).toBe(key);
  });
});
