import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, test } from 'vitest';
import { SCOPES } from '../../server/auth/deft.ts';
import { startFakeDeft, type FakeDeft } from '../../test/fake-deft/index.ts';
import { clean, look, NEEDED } from './deft.ts';

const open: (Server | FakeDeft)[] = [];
afterEach(async () => { for (const one of open.splice(0)) if ('stop' in one) await one.stop(); else { one.close(); one.closeAllConnections(); } });
const site = async (answer: (path: string, say: (status: number, body: unknown, headers?: Record<string, string>) => void) => void) => {
  const listener: RequestListener = (from, to) => answer(from.url!, (status, body, headers = {}) => to.writeHead(status, { 'Content-Type': typeof body === 'string' ? 'text/html' : 'application/json', ...headers }).end(typeof body === 'string' ? body : JSON.stringify(body)));
  const server = createServer(listener);
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
  open.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};
/** What a Deft answers at the places that are looked at. */
const answers = (url: () => string, more: Record<string, [number, unknown]> = {}) => (path: string, say: (status: number, body: unknown) => void) => {
  const all: Record<string, [number, unknown]> = {
    '/.well-known/oauth-authorization-server': [200, { issuer: url(), authorization_endpoint: `${url()}/oauth/authorize`, registration_endpoint: `${url()}/oauth/register`, scopes_supported: NEEDED }],
    '/oauth/register': [400, { error: 'invalid_client_metadata' }], '/api/mcp/v1/ping': [401, { error: { code: 'unauthorized' } }], '/health': [200, { status: 'ok', release: '1.4.0' }], ...more,
  };
  say(...(all[path] ?? [404, 'Not here']));
};

test('an address is taken as somebody types or copies it', () => {
  for (const [typed, is] of [
    ['team.example', 'https://team.example'], [' https://team.example/inbox?tab=2#top ', 'https://team.example'], ['http://team.example', 'http://team.example'], ['Team.Example/', 'https://team.example'], ['team.example:8443/x', 'https://team.example:8443'],
    ['localhost:3000', 'http://localhost:3000'], ['http://127.0.0.1:3000/x', 'http://127.0.0.1:3000'], ['grüße.example', 'https://xn--gre-6ka8l.example'], ['<https://team.example>', 'https://team.example'],
    ['', null], ['team', null], ['my team', null], ['maya@team.example', null], ['ftp://team.example', null], ['javascript:alert(1)', null],
  ] as const) expect([typed, clean(typed)]).toEqual([typed, is]);
});
test('every permission the server asks for is looked for', () => { expect([...NEEDED].sort()).toEqual([...new Set(Object.values(SCOPES).flat())].sort()); });

describe('is there a Deft', () => {
  test('one that is there is taken, and nothing is left behind in it', async () => {
    const deft = await startFakeDeft();
    open.push(deft);
    expect(await look(`${deft.url}/inbox`)).toEqual({ ok: true, deft: deft.url, api: deft.url });
    expect(deft.grants).toEqual([]);
  });
  test('one that says all about itself is taken', async () => { const url: string = await site(answers(() => url)); expect(await look(url)).toEqual({ ok: true, deft: url, api: url }); });
  test('one that goes by another address is taken at that one, and one that sends us on is followed', async () => {
    const real: string = await site(answers(() => real)), alias = await site(answers(() => real)), sends = await site((_, say) => say(301, '', { Location: `${real}/x` }));
    expect(await look(alias)).toEqual({ ok: true, deft: real, api: real });
    expect(await look(sends)).toEqual({ ok: true, deft: real, api: real });
  });
  test('one whose API has another address is taken with both', async () => {
    const api: string = await site(answers(() => api, { '/.well-known/oauth-authorization-server': [200, { get issuer() { return api; }, authorization_endpoint: 'http://localhost:3000/oauth/authorize' }] }));
    expect(await look(api)).toEqual({ ok: true, deft: 'http://localhost:3000', api });
  });
  test('sites that send us round in a circle are left', async () => {
    const one: string = await site((_, say) => say(302, '', { Location: other })), other: string = await site((_, say) => say(302, '', { Location: one }));
    expect(await look(one)).toMatchObject({ ok: false, text: expect.stringContaining('is not Deft') });
  });
  const no = async (address: string) => { const it = await look(address); if (it.ok) throw new Error('it was taken'); return it.text; };
  test('nobody there: the words say so', async () => {
    expect(await no('http://127.0.0.1:1')).toContain('127.0.0.1:1 does not answer');
    expect(await no('no-such-place.invalid')).toContain('There is no no-such-place.invalid, or this computer is not on the internet');
  });
  test('something else there: the words say so', async () => { expect(await no(await site((_, say) => say(200, '<h1>A shop</h1>')))).toContain('is not Deft'); });
  test('a Deft that is too old: the words name what is missing', async () => {
    const old = await site((path, say) => (path === '/health' ? say(200, { release: '1.4.0' }) : say(404, 'Not here')));
    expect(await no(old)).toMatch(/\(1\.4\.0\) is too old for Email\. It does not have: a way for apps to sign in; a way for apps to read and make tasks and pages\. Ask whoever runs it to update it\./);
    const less: string = await site(answers(() => less, { '/api/mcp/v1/ping': [404, {}] }));
    expect(await no(less)).toContain('It does not have: a way for apps to read and make tasks and pages.');
    const fewer: string = await site(answers(() => fewer, { '/.well-known/oauth-authorization-server': [200, { scopes_supported: NEEDED.filter((one) => one !== 'write:calendar') }] }));
    expect(await no(fewer)).toContain('It does not have: the permission for write calendar.');
  });
  test('a Deft that is being repaired is not called old', async () => { const url: string = await site(answers(() => url, { '/oauth/register': [503, {}] })); expect(await no(url)).toContain('busy or being repaired'); });
  test('no sign-in over an open line', async () => { expect(await no('http://team.example')).toBe('Email signs in only over a secure connection. Try it with https://team.example.'); });
});
