import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import tls from 'node:tls';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ALWAYS, SCOPES } from '../../server/auth/deft.ts';
import { startFakeDeft, type FakeDeft } from '../../test/fake-deft/index.ts';
import { clean, look, NEEDED } from './deft.ts';
import { Ending } from './places.ts';

const open: (Server | FakeDeft)[] = [];
afterEach(async () => { vi.unstubAllGlobals(); for (const one of open.splice(0)) if ('stop' in one) await one.stop(); else { one.close(); one.closeAllConnections(); } });
type Say = (status: number, body: unknown, headers?: Record<string, string>) => void;
const site = async (answer: (path: string, say: Say) => void) => {
  const listener: RequestListener = (from, to) => answer(from.url!, (status, body, headers = {}) => to.writeHead(status, { 'Content-Type': typeof body === 'string' ? 'text/html' : 'application/json', ...headers }).end(typeof body === 'string' ? body : JSON.stringify(body)));
  const server = createServer(listener);
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
  open.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};
const ABOUT = '/.well-known/oauth-authorization-server';
const about = (url: string, more: object = {}) => ({ issuer: url, authorization_endpoint: `${url}/oauth/authorize`, token_endpoint: `${url}/oauth/token`, registration_endpoint: `${url}/oauth/register`, scopes_supported: NEEDED, ...more });
/** What a Deft answers at the places that are looked at. */
const answers = (url: () => string, more: Record<string, [number, unknown]> = {}) => (path: string, say: Say) => {
  const all: Record<string, [number, unknown]> = {
    [ABOUT]: [200, about(url())], '/oauth/register': [400, { error: 'invalid_client_metadata' }], '/api/mcp/v1/ping': [401, { error: { code: 'unauthorized' } }], '/health': [200, { status: 'ok', release: '1.4.0' }], ...more,
  };
  say(...(all[path] ?? [404, 'Not here']));
};
/** The internet, made up: each name with what it answers. Everything that was asked is written down. */
const internet = (sites: Record<string, (path: string, say: Say) => void>) => {
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (address: string) => {
    const { origin, pathname } = new URL(address);
    asked.push(address);
    if (!sites[origin]) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
    return new Promise<Response>((done) => sites[origin]!(pathname, (status, body, headers) => done(new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers }))));
  });
  return asked;
};
const no = async (address: string) => { const it = await look(address); if (it.ok) throw new Error(`it was taken: ${JSON.stringify(it)}`); return it.text; };

test('an address is taken as somebody types or copies it', () => {
  for (const [typed, is] of [
    ['team.example', 'https://team.example'], [' https://team.example/inbox?tab=2#top ', 'https://team.example'], ['http://team.example', 'http://team.example'], ['Team.Example/', 'https://team.example'], ['team.example:8443/x', 'https://team.example:8443'],
    ['localhost:3000', 'http://localhost:3000'], ['http://127.0.0.1:3000/x', 'http://127.0.0.1:3000'], ['grüße.example', 'https://xn--gre-6ka8l.example'], ['<https://team.example>', 'https://team.example'],
    ['', null], ['team', null], ['my team', null], ['maya@team.example', null], ['ftp://team.example', null], ['javascript:alert(1)', null], ['file:///etc/passwd', null], ['..', null], ['https://..', null], ['https://a..example', null],
  ] as const) expect([typed, clean(typed)]).toEqual([typed, is]);
});
test('every permission that Email can not do without is looked for, and a Deft that does not know Defty for apps is taken all the same', () => {
  expect([...NEEDED].sort()).toEqual([...ALWAYS].sort());
  expect(Object.values(SCOPES).flat().filter((one) => !NEEDED.includes(one))).toEqual(['ask:defty']);
});

describe('is there a Deft', () => {
  test('one that is there is taken, and nothing is left behind in it', async () => {
    const deft = await startFakeDeft();
    open.push(deft);
    expect(await look(`${deft.url}/inbox`)).toEqual({ ok: true, deft: deft.url, api: deft.url });
    expect(deft.grants).toEqual([]);
  });
  test('one that says all about itself is taken', async () => { const url: string = await site(answers(() => url)); expect(await look(url)).toEqual({ ok: true, deft: url, api: url }); });
  test('sites that send us round in a circle are left', async () => {
    const one: string = await site((_, say) => say(302, '', { Location: other })), other: string = await site((_, say) => say(302, '', { Location: one }));
    expect(await look(one)).toMatchObject({ ok: false, text: expect.stringContaining('is not Deft') });
  });
  test('nobody there: the words say so', async () => {
    expect(await no('http://127.0.0.1:1')).toContain('127.0.0.1:1 does not answer');
    internet({});
    expect(await no('no-such-place.example')).toContain('There is no no-such-place.example, or this computer is not on the internet');
  });
  test('something else there: the words say so', async () => { expect(await no(await site((_, say) => say(200, '<h1>A shop</h1>')))).toContain('is not Deft'); });
  test('a Deft that is too old: the words name what is missing', async () => {
    const old = await site((path, say) => (path === '/health' ? say(200, { release: '1.4.0' }) : say(404, 'Not here')));
    expect(await no(old)).toMatch(/\(1\.4\.0\) is too old for Email\. It does not have: a way for apps to sign in; a way for apps to read and make tasks and pages\. Ask whoever runs it to update it\./);
    const less: string = await site(answers(() => less, { '/api/mcp/v1/ping': [404, {}] }));
    expect(await no(less)).toContain('It does not have: a way for apps to read and make tasks and pages.');
    const fewer: string = await site(answers(() => fewer, { [ABOUT]: [200, { scopes_supported: NEEDED.filter((one) => one !== 'write:calendar') }] }));
    expect(await no(fewer)).toContain('It does not have: the permission for write calendar.');
  });
  test('a Deft that is being repaired is not called old', async () => { const url: string = await site(answers(() => url, { '/oauth/register': [503, {}] })); expect(await no(url)).toContain('busy or being repaired'); });
  test('no sign-in over an open line', async () => { expect(await no('http://team.example')).toBe('Email signs in only over a secure connection. Try it with https://team.example.'); });
  test('the look ends when Email ends', async () => {
    const slow = await site(() => {}), end = new AbortController();
    setTimeout(() => end.abort(), 100);
    await expect(look(slow, end.signal)).rejects.toThrow(Ending);
  });
});

describe('what an answer says about another address is not believed', () => {
  const REAL = 'https://real.example', WWW = 'https://www.team.example', TEAM = 'https://team.example', EVIL = 'https://evil.example';
  test('one that goes by another address is taken at that one, when that one says so itself. Being sent on is counted apart', async () => {
    const asked = internet({ [WWW]: (_, say) => say(301, '', { Location: `${TEAM}/x` }), [TEAM]: answers(() => REAL), [REAL]: answers(() => REAL) });
    expect(await look('www.team.example')).toEqual({ ok: true, deft: REAL, api: REAL });
    expect(asked.filter((one) => one.endsWith('/oauth/register'))).toEqual([`${REAL}/oauth/register`]);
  });
  test('one that names a third one again is not followed a second time', async () => {
    internet({ [TEAM]: answers(() => REAL), [REAL]: answers(() => EVIL), [EVIL]: answers(() => EVIL) });
    expect(await no('team.example')).toBe(`For whoever runs this Deft: at ${TEAM} it says that its address is ${REAL}, and Email can sign in only when a Deft gives the address it is opened with.`);
  });
  test('one that gives itself out right and sends people to sign in elsewhere, or the other way round, is not taken', async () => {
    for (const more of [{ authorization_endpoint: `${EVIL}/oauth/authorize` }, { issuer: EVIL }, { token_endpoint: `${EVIL}/token` }, { registration_endpoint: `${EVIL}/register` }]) {
      internet({ [TEAM]: answers(() => TEAM, { [ABOUT]: [200, about(TEAM, more)] }), [EVIL]: answers(() => EVIL) });
      expect(await no('team.example')).toContain(`it says that its address is ${EVIL}`);
    }
  });
  test('an address on the internet leads neither to this computer nor to an open line', async () => {
    for (const to of ['http://localhost:3000', 'http://127.0.0.1:3000', 'http://[::1]:3000', 'https://localhost', 'https://x.localhost', 'https://127.0.0.2', 'http://other.example']) {
      const asked = internet({ [TEAM]: answers(() => to), [new URL(to).origin]: answers(() => to) });
      expect(await no('team.example')).toContain('For whoever runs this Deft');
      const sent = internet({ [TEAM]: (_, say) => say(302, '', { Location: `${to}/x` }), [new URL(to).origin]: answers(() => to) });
      expect(await no('team.example')).toContain('Email does not go there from an address on the internet');
      for (const one of [...asked, ...sent]) expect(one.startsWith(TEAM)).toBe(true);
    }
  });
  test('a public name that begins like a number of this computer is an address on the internet', async () => {
    const ODD = 'https://127.team.example', to = 'http://localhost:3000';
    const asked = internet({ [ODD]: answers(() => to), [to]: answers(() => to) });
    expect(await no('127.team.example')).toContain('For whoever runs this Deft');
    expect(asked.every((one) => one.startsWith(ODD))).toBe(true);
    internet({ [ODD]: (_, say) => say(302, '', { Location: `${to}/x` }), [to]: answers(() => to) });
    expect(await no('127.team.example')).toContain('Email does not go there from an address on the internet');
    // And others may lead there.
    internet({ [TEAM]: (_, say) => say(301, '', { Location: `${ODD}/` }), [ODD]: answers(() => ODD) });
    expect(await look('team.example')).toEqual({ ok: true, deft: ODD, api: ODD });
  });
  test('what is no address of the web is none', async () => {
    for (const odd of ['javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,x', 'nothing', 7, null]) {
      internet({ [TEAM]: answers(() => TEAM, { [ABOUT]: [200, about(TEAM, { authorization_endpoint: odd })] }) });
      expect(await no('team.example')).toContain('it says that its address is one that is none');
    }
    internet({ [TEAM]: (_, say) => say(302, '', { Location: 'javascript:alert(1)' }) });
    expect(await no('team.example')).toContain('is not Deft');
  });
  test('two addresses are taken only on a developer\'s machine, when both name the same pair', async () => {
    const pages: string = await site((path, say) => (path === ABOUT ? say(200, about(api, { authorization_endpoint: `${pages}/oauth/authorize` })) : say(404, ''))), api: string = await site(answers(() => api, { get [ABOUT](): [number, unknown] { return [200, about(api, { authorization_endpoint: `${pages}/oauth/authorize` })]; } }));
    for (const typed of [pages, api]) expect(await look(typed)).toEqual({ ok: true, deft: pages, api });
    // The other one knows nothing of it.
    const alone: string = await site(answers(() => alone, { get [ABOUT](): [number, unknown] { return [200, about(alone, { authorization_endpoint: 'http://127.0.0.1:1/oauth/authorize' })]; } }));
    expect(await no(alone)).toMatch(/does not answer|For whoever runs this Deft/);
    const other: string = await site(answers(() => other)), half: string = await site(answers(() => half, { get [ABOUT](): [number, unknown] { return [200, about(half, { authorization_endpoint: `${other}/oauth/authorize` })]; } }));
    expect(await no(half)).toContain('For whoever runs this Deft');
  });
  test('a Deft on this computer as it is installed: only its API says anything about it, and its pages name the API to the browser', async () => {
    const policy = (...names: string[]) => ({ 'Content-Security-Policy': `default-src 'self'; connect-src 'self' ${names.join(' ')}; frame-ancestors 'none'` });
    const pages: string = await site((path, say) => (path === '/' ? say(307, '', { Location: '/dashboard', ...policy('http://127.0.0.1:1', api, api.replace('http', 'ws')) }) : say(404, 'Not here')));
    const api: string = await site(answers(() => api, { get [ABOUT](): [number, unknown] { return [200, about(api, { authorization_endpoint: `${pages}/oauth/authorize` })]; } }));
    for (const typed of [pages, api, `${pages}/inbox`, pages.replace('127.0.0.1', 'localhost')]) expect(await look(typed)).toEqual({ ok: true, deft: pages, api });
    // Pages that name an API that belongs to other pages, and an API whose pages name another one.
    const stranger = await site((path, say) => (path === '/' ? say(200, '', policy(api)) : say(404, ''))), left = await site((_, say) => say(200, '', policy('http://127.0.0.1:1')));
    expect(await look(stranger)).toEqual({ ok: true, deft: pages, api });
    const alone: string = await site(answers(() => alone, { get [ABOUT](): [number, unknown] { return [200, about(alone, { authorization_endpoint: `${left}/oauth/authorize` })]; } }));
    expect(await no(alone)).toContain('For whoever runs this Deft');
    // Pages that say that they belong to another Deft are believed, also when they name this API to the browser.
    const torn: string = await site((path, say) => (path === '/' ? say(200, '', policy(own)) : path === ABOUT ? say(200, about(torn)) : say(404, ''))), own: string = await site(answers(() => own, { get [ABOUT](): [number, unknown] { return [200, about(own, { authorization_endpoint: `${torn}/oauth/authorize` })]; } }));
    expect(await no(own)).toContain('For whoever runs this Deft');
    // Nobody is sent from this computer to the internet by that.
    const asked = internet({ 'http://localhost:3000': (_, say) => say(404, '', policy('https://evil.example')), 'https://evil.example': answers(() => 'https://evil.example') });
    expect(await no('localhost:3000')).toContain('is not Deft');
    expect(asked.every((one) => new URL(one).origin === 'http://localhost:3000')).toBe(true);
    // And on the internet pages say nothing of the kind.
    const far = internet({ [TEAM]: (_, say) => say(404, '', policy(REAL)), [REAL]: answers(() => REAL) });
    expect(await no('team.example')).toContain('is not Deft');
    expect(far.every((one) => one.startsWith(TEAM))).toBe(true);
  });
  test('no more than 64 KB of an answer is read', async () => {
    let sent = 0;
    const server = createServer((_, to) => { to.writeHead(200, { 'Content-Type': 'application/json' }); const more = () => { while (!to.destroyed && sent < 50_000_000) { sent += 65_536; if (!to.write(' '.repeat(65_536))) return void to.once('drain', more); } to.end('{}'); }; more(); });
    await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
    open.push(server);
    expect(await no(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)).toContain('is not Deft');
    expect(sent).toBeLessThan(20_000_000);
  });
});
test('a Node that cannot take what this computer trusts starts all the same', async () => {
  const real = tls.setDefaultCACertificates;
  vi.resetModules();
  try {
    Object.assign(tls, { setDefaultCACertificates: undefined });
    const { trustThisComputer } = await import('./deft.ts');
    expect(() => trustThisComputer()).not.toThrow();
  } finally { Object.assign(tls, { setDefaultCACertificates: real }); }
});
