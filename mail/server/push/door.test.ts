/** Where a push may go. The address comes from a browser, and nobody believes it. */
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import { certificates } from '../providers/imap/test/rig.ts';
import { mayKeep, PATIENCE, placeOf, push, type Said } from './door.ts';
import { pushService, type PushService } from './test/push-service.ts';
import { seal } from './seal.ts';

let service: PushService;
const never = new AbortController().signal, patience = PATIENCE.ms;
beforeAll(async () => { service = await pushService(); });
afterAll(() => service.stop());
afterEach(() => { Object.assign(service.behaviour, { status: 201, more: {}, silent: false, meanwhile: null }); service.asked.length = 0; PATIENCE.ms = patience; });
const to = (address: string, last = () => {}, config: Parameters<typeof push>[0] = service.config, body: Buffer = Buffer.from('x')): Promise<Said> => push(config, address, body, () => ({ TTL: '60' }), last, never);

test('only https to a name on the usual port', () => {
  for (const good of ['https://push.example/send/abc', 'https://push.example:443/send/abc?x=y', 'https://a.b-c.example/']) expect([good, placeOf(good)?.hostname]).toEqual([good, new URL(good).hostname]);
  for (const bad of ['http://push.example/a', 'ftp://push.example/a', 'https://push.example:8443/a', 'https://user@push.example/a', 'https://user:pass@push.example/a', 'https://push.example/a#b', 'https://localhost/a', 'https://127.0.0.1/a', 'https://8.8.8.8/a', 'https://2130706433/a', 'https://0x7f.1/a', 'https://[::1]/a', 'https://[2606:4700::1111]/a',
    'https://intranet/a', 'file:///etc/passwd', 'data:,x', 'javascript:1', '', 'push.example', `https://push.example/${'a'.repeat(2000)}`]) expect([bad, placeOf(bad)]).toEqual([bad, null]);
});

test('a name that leads inside is refused when it comes in, and once more right before each sending', async () => {
  const inside = `https://inside.example:${service.port}/send/a`;
  expect([await mayKeep(service.config, inside), await to(inside)]).toEqual(['no', { is: 'gone' }]);
  // It was good yesterday.
  let address = '203.0.114.9';
  const config = { push: { ...service.config.push, lookup: async () => [{ address, family: 4 }] } }, one = `https://moves.example:${service.port}/send/a`;
  expect(await mayKeep(config, one)).toBe('yes');
  for (address of ['127.0.0.1', '10.1.2.3', '169.254.169.254', '192.168.1.1', '::1', 'fd00::1', '::ffff:10.0.0.5']) expect([address, await to(one, undefined, config)]).toEqual([address, { is: 'gone' }]);
  // One of several is enough.
  const both = { push: { ...service.config.push, lookup: async () => [{ address: '203.0.114.9', family: 4 }, { address: '10.0.0.5', family: 4 }] } };
  expect(await to(one, undefined, both)).toEqual({ is: 'gone' });
  expect(service.asked).toEqual([]);
});

test('the names an owner allows for mail servers are not for this, and without the settings of a test this machine is out of reach', async () => {
  const lookup = async () => [{ address: '127.0.0.1', family: 4 }], ca = certificates().ca, address = service.browser().endpoint;
  expect(await to(address, undefined, { net: { lookup, ca, allowPrivate: ['mail.example'] } } as never)).toEqual({ is: 'gone' });
  expect(await to(address, undefined, { push: { lookup, ca, ports: [String(service.port)] } })).toEqual({ is: 'gone' });
  expect(service.asked).toEqual([]);
});

test('what the push service answers, and what that means', async () => {
  const browser = service.browser(), body = seal('{"a":1}', browser.keys), send = () => to(browser.endpoint, undefined, undefined, body);
  expect(await send()).toEqual({ is: 'taken' });
  expect([browser.got.map((one) => one.said), service.asked[0]!.method, service.asked[0]!.headers.ttl]).toEqual([[{ a: 1 }], 'POST', '60']);
  for (const [status, said] of [[404, 'gone'], [410, 'gone'], [400, 'no'], [403, 'no'], [413, 'no'], [500, 'later'], [503, 'later'], [429, 'later']] as const) { service.behaviour.status = status; expect([status, (await send()).is]).toEqual([status, said]); }
  Object.assign(service.behaviour, { status: 429, more: { 'Retry-After': '120' } });
  expect(await send()).toEqual({ is: 'later', ms: 120_000 });
  Object.assign(service.behaviour, { status: 503, more: { 'Retry-After': new Date(Date.now() + 60_000).toUTCString() } });
  expect((await send() as { ms: number }).ms).toBeGreaterThan(50_000);
  // Nobody waits for longer than a day because somebody says so.
  Object.assign(service.behaviour, { more: { 'Retry-After': '99999999999' } });
  expect(await send()).toEqual({ is: 'later', ms: 24 * 3_600_000 });
});

test('it never follows where it is led, and no answer in time is nobody knows', async () => {
  const browser = service.browser(), other = service.browser();
  Object.assign(service.behaviour, { status: 307, more: { Location: other.endpoint } });
  expect(await to(browser.endpoint)).toEqual({ is: 'no' });
  expect(service.asked.map((one) => one.path)).toEqual([new URL(browser.endpoint).pathname]);
  Object.assign(service.behaviour, { status: 201, more: {}, silent: true });
  PATIENCE.ms = 300;
  const began = Date.now();
  expect(await to(browser.endpoint)).toEqual({ is: 'unsure' });
  expect(Date.now() - began).toBeLessThan(2000);
});

test('a wrong certificate, or nobody there: nothing has left', async () => {
  const { wrongCert, wrongKey } = certificates();
  let asked = 0;
  const wrong = createServer({ cert: wrongCert, key: wrongKey }, (_, say) => { asked++; say.end(); });
  await new Promise<void>((go) => wrong.listen(0, '127.0.0.1', go));
  const port = String((wrong.address() as AddressInfo).port), config = { push: { ...service.config.push, ports: [port] } };
  expect(await to(`https://mail.example:${port}/a`, undefined, config)).toEqual({ is: 'later', ms: 0 });
  await new Promise((done) => { wrong.closeAllConnections(); wrong.close(done); });
  expect(await to(`https://mail.example:${port}/a`, undefined, config)).toEqual({ is: 'later', ms: 0 });
  expect(await to(`https://nobody.invalid:${port}/a`, undefined, config)).toEqual({ is: 'later', ms: 0 });
  expect(asked).toBe(0);
});

test('the last look comes when the line is there and before anything leaves', async () => {
  const browser = service.browser();
  await expect(to(browser.endpoint, () => { throw new Error('not any more'); })).rejects.toThrow('not any more');
  await new Promise((go) => setTimeout(go, 50));
  expect(service.asked).toEqual([]);
});
