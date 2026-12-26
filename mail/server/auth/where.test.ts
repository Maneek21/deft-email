/** Where Deft is asked: found by its own words, and said to the owner of the server when it cannot be found. */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, test } from 'vitest';
import { startFakeDeft, type FakeDeft } from '../../test/fake-deft/index.ts';
import { rig, until, type Rig } from '../../test/help/server.ts';

const open: { stop(): Promise<unknown> }[] = [];
afterEach(async () => { for (const one of open.splice(0).reverse()) await one.stop(); });
/** Something that answers on this machine: for each path a status, a body and headers. */
const site = async (answer: (path: string) => [number, string, Record<string, string>?]): Promise<string> => {
  const server: Server = createServer((from, to) => { const [status, body, headers = {}] = answer(from.url!); to.writeHead(status, headers).end(body); });
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
  open.push({ stop: () => new Promise((done) => { server.close(done); server.closeAllConnections(); }) });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};
const deftOf = async (): Promise<FakeDeft> => { const deft = await startFakeDeft(); open.push(deft); return deft; };
const start = async (deft: FakeDeft, url: string, api = url): Promise<Rig> => { const one = await rig({ deft, config: { deft: { url, api } } }); open.push(one); return one; };
const said = (one: Rig) => until(() => one.lines.find((line) => /Deft (at|answers|does)|say that it is Deft|^DEFT_API_URL/.test(line)), 'nothing was said about Deft');
/** The pages of a Deft whose API has an address of its own. */
const pagesOf = (api: string) => site((path) => [path === '/' ? 307 : 404, '', { 'Content-Security-Policy': `default-src 'self'; connect-src 'self' ${api} ${api.replace('http', 'ws')}` }]);

describe('a Deft on this computer as it is installed, its pages at one address and its API at another', () => {
  test('needs only the address of its pages: signing in, asking and saving a file go to the API', async () => {
    const deft = await deftOf(), url = await pagesOf(deft.url), one = await start(deft, url);
    deft.behaviour.pages = url;
    expect(await said(one)).toBe(`Deft answers at ${url}.`);
    const maya = one.page(), begun = await maya.ask('signInStart', { in: { way: 'page', browser: maya.browser } }), consent = new URL(begun.body.url);
    expect([consent.origin, consent.searchParams.get('resource')]).toEqual([url, `${deft.url}/api/mcp/v1`]);
    const back = await deft.agree(`${deft.url}${consent.pathname}${consent.search}`, 'u_maya');
    maya.session = (await maya.ask('signInFinish', { in: { code: back.searchParams.get('code'), state: back.searchParams.get('state'), browser: maya.browser } })).body.session;
    const me = await maya.ask('me');
    expect([me.status, me.body.workspace.url]).toEqual([200, url]);
    await one.deps.auth.upload({ upload_url: `${deft.url}/api/mcp-drive-upload/none`, headers: {} }, new Uint8Array(1)).then(() => { throw new Error('it was taken'); }, (error: { code: string }) => expect(error.code).toBe('deft-said-no'));
    await expect(one.deps.auth.upload({ upload_url: `${url}/api/mcp-drive-upload/none`, headers: {} }, new Uint8Array(1))).rejects.toThrow('not one of this Deft');
  });
  test('it may start after Email: the next sign-in finds it', async () => {
    const deft = await deftOf(), url = await pagesOf(deft.url);
    deft.behaviour.pages = url;
    deft.behaviour.status = 503;
    const one = await start(deft, url), maya = one.page(), begin = () => maya.ask('signInStart', { in: { way: 'page', browser: maya.browser } });
    expect(await said(one)).toMatch(/^Deft does not answer at http:\/\/127\.0\.0\.1:\d+\. Is it running\? Look at DEFT_URL\./);
    expect((await begin()).body.error.code).toBe('deft-away');
    deft.behaviour.status = null;
    expect((await begin()).status).toBe(200);
  });
  test('its pages name other things of this computer too, and one that is away does not hide it', async () => {
    const deft = await deftOf(), url = await site((path) => [path === '/' ? 200 : 404, '', { 'Content-Security-Policy': `img-src 'self' http://127.0.0.1:1; connect-src 'self' http://127.0.0.1:1 ${deft.url}` }]), one = await start(deft, url);
    deft.behaviour.pages = url;
    expect(await said(one)).toBe(`Deft answers at ${url}.`);
    const maya = one.page();
    expect((await maya.ask('signInStart', { in: { way: 'page', browser: maya.browser } })).status).toBe(200);
  });
  test('another Deft of this computer that its pages name first is not taken for it', async () => {
    const [other, deft] = [await deftOf(), await deftOf()], url = await site((path) => [path === '/' ? 200 : 404, '', { 'Content-Security-Policy': `connect-src 'self' ${other.url} ${deft.url}` }]);
    deft.behaviour.pages = url;
    expect(await said(await start(deft, url))).toBe(`Deft answers at ${url}.`);
  });
  test('both addresses are set, and what stands before the API has no answer to what it goes by: signing in goes on', async () => {
    const deft = await deftOf(), url = await pagesOf(deft.url), one = await start(deft, url, deft.url), maya = one.page();
    Object.assign(deft.behaviour, { pages: url, saysNothing: true });
    const consent = new URL((await maya.ask('signInStart', { in: { way: 'page', browser: maya.browser } })).body.url);
    expect([consent.origin, consent.searchParams.get('resource')]).toEqual([url, `${deft.url}/api/mcp/v1`]);
  });
  test('the same when both are one address, and when the connection is closed in place of an answer', async () => {
    const deft = await deftOf(), one = await rig({ deft, config: { deft: { url: deft.url, api: deft.url, named: true } } }), maya = one.page();
    open.push(one);
    deft.behaviour.saysNothing = true;
    const consent = new URL((await maya.ask('signInStart', { in: { way: 'page', browser: maya.browser } })).body.url);
    expect([consent.origin, consent.searchParams.get('resource')]).toEqual([deft.url, `${deft.url}/api/mcp/v1`]);
    const door = createServer((from, to) => {
      if (from.url!.startsWith('/.well-known')) return void from.socket.destroy();
      const parts: Buffer[] = [];
      from.on('data', (part: Buffer) => parts.push(part)).on('end', () => { void fetch(`${deft.url}${from.url}`, { method: from.method, headers: { 'Content-Type': 'application/json' }, body: Buffer.concat(parts) }).then(async (its) => { to.writeHead(its.status, { 'Content-Type': 'application/json' }).end(await its.text()); }); });
    });
    await new Promise<void>((done) => { door.listen(0, '127.0.0.1', done); });
    open.push({ stop: () => new Promise((done) => { door.close(done); door.closeAllConnections(); }) });
    const api = `http://127.0.0.1:${(door.address() as AddressInfo).port}`, url = await pagesOf(api), noah = (await start(deft, url, api)).page();
    const other = new URL((await noah.ask('signInStart', { in: { way: 'page', browser: noah.browser } })).body.url);
    expect([other.origin, other.searchParams.get('resource')]).toEqual([url, `${api}/api/mcp/v1`]);
  });
  test('one address that people have signed in with before goes on as it was, when only that question has no answer', async () => {
    const deft = await deftOf(), one = await start(deft, deft.url), begin = () => { const maya = one.page(); return maya.ask('signInStart', { in: { way: 'page', browser: maya.browser } }); };
    deft.behaviour.saysNothing = true;
    expect((await begin()).body.error.code).toBe('deft-away');
    deft.behaviour.saysNothing = false;
    await one.signIn('u_maya');
    await one.restart(() => { deft.behaviour.saysNothing = true; });
    expect(new URL((await begin()).body.url).searchParams.get('resource')).toBe(`${deft.url}/api/mcp/v1`);
  });
  test('while its own API is away, nobody is sent to another Deft of this computer that its pages name', async () => {
    const [other, deft] = [await deftOf(), await deftOf()], url = await site((path) => [path === '/' ? 200 : 404, '', { 'Content-Security-Policy': `connect-src 'self' ${other.url} ${deft.url}` }]);
    Object.assign(deft.behaviour, { pages: url, status: 503 });
    const one = await start(deft, url), maya = one.page();
    expect(await said(one)).toContain(`Deft does not answer at ${deft.url}. `);
    expect((await maya.ask('signInStart', { in: { way: 'page', browser: maya.browser } })).body.error.code).toBe('deft-away');
  });
  test('its pages are asked for by another name of this computer, and something else that they name is away: the log says the right name', async () => {
    const deft = await deftOf(), url = await site((path) => [path === '/' ? 200 : 404, '', { 'Content-Security-Policy': `connect-src 'self' http://127.0.0.1:1 ${deft.url}` }]), pages = url.replace('127.0.0.1', 'localhost');
    deft.behaviour.pages = pages;
    expect(await said(await start(deft, url))).toBe(`Deft at ${url} says that people open it at ${pages}. Set DEFT_URL to that, and start Email again.`);
  });
  test('both are one address that does not say what it goes by, and something else that its pages name is away: what was set counts', async () => {
    const deft = await deftOf(), url = await site((path) => [path === '/' ? 200 : path === '/oauth/register' ? 201 : 404, path === '/oauth/register' ? '{"client_id":"c_1"}' : '', { 'Content-Type': 'application/json', 'Content-Security-Policy': "connect-src 'self' http://127.0.0.1:1" }]);
    const one = await rig({ deft, config: { deft: { url, api: url, named: true } } }), maya = one.page();
    open.push(one);
    const consent = new URL((await maya.ask('signInStart', { in: { way: 'page', browser: maya.browser } })).body.url);
    expect([consent.origin, consent.searchParams.get('resource')]).toEqual([url, `${url}/api/mcp/v1`]);
  });
  test('the address of its API in place of that of its pages: the log names the right one', async () => {
    const deft = await deftOf(), url = await pagesOf(deft.url);
    deft.behaviour.pages = url;
    const one = await start(deft, deft.url), maya = one.page();
    expect(await said(one)).toBe(`Deft at ${deft.url} says that people open it at ${url}. Set DEFT_URL to that, and start Email again.`);
    expect((await maya.ask('signInStart', { in: { way: 'page', browser: maya.browser } })).body.error.code).toBe('wrong-setting');
  });
  test('pages lead nowhere but to an address of this computer that says the same', async () => {
    const deft = await deftOf(), stranger = await pagesOf(deft.url), one = await start(deft, stranger);
    expect(await said(one)).toBe(`Deft at ${stranger} says that people open it at ${deft.url}. Set DEFT_URL to that, and start Email again.`);
    const maya = one.page();
    expect((await maya.ask('signInStart', { in: { way: 'page', browser: maya.browser } })).body.error.code).toBe('wrong-setting');
  });
});

describe('beside Deft on the same machine, over a network of Docker', () => {
  /** Deft for the internet goes by `url`. Here it is asked at the name `deft`, which leads to `address`. */
  const beside = async (address: string | string[], more: { url?: string; pages?: string } = {}) => {
    const deft = await deftOf(), url = more.url ?? 'https://team.example', port = new URL(deft.url).port, looked: string[] = [];
    Object.assign(deft.behaviour, { goesBy: url, pages: more.pages ?? url });
    const one = await rig({ deft, config: { deft: { url, api: `http://deft:${port}` }, net: { lookup: async (name) => { looked.push(name); return [address].flat().map((it) => ({ address: it, family: it.includes(':') ? 6 : 4 })); } } } });
    open.push(one);
    return { deft, one, url, looked };
  };
  test('it is asked there and goes by its own address: signing in, asking and saving a file', async () => {
    const { deft, one, url, looked } = await beside('127.0.0.1');
    expect(await said(one)).toBe(`Deft answers at ${url}.`);
    const maya = one.page(), begun = await maya.ask('signInStart', { in: { way: 'page', browser: maya.browser } }), consent = new URL(begun.body.url);
    expect([consent.origin, consent.searchParams.get('resource')]).toEqual([url, `${url}/api/mcp/v1`]);
    const back = await deft.agree(`${deft.url}${consent.pathname}${consent.search}`, 'u_maya');
    maya.session = (await maya.ask('signInFinish', { in: { code: back.searchParams.get('code'), state: back.searchParams.get('state'), browser: maya.browser } })).body.session;
    expect((await maya.ask('me')).body.workspace.url).toBe(url);
    await expect(one.deps.auth.upload({ upload_url: `${url}/api/mcp-drive-upload/none`, headers: {} }, new Uint8Array(1))).rejects.toMatchObject({ code: 'deft-said-no' });
    expect(new Set(looked)).toEqual(new Set(['deft']));
    expect(looked.length).toBeGreaterThan(4);
  });
  test('nothing is sent when the name leads anywhere but into a network this machine is in', async () => {
    for (const address of ['93.184.215.14', '10.255.255.1', '198.51.100.7', '2001:4860:4860::8888', 'fd12:3456::1', ['127.0.0.1', '93.184.215.14']]) {
      const { deft, one } = await beside(address);
      expect(await said(one), String(address)).toMatch(/^DEFT_API_URL is http:\/\/deft:\d+, and deft leads out of the networks of this machine\. Without https nothing is sent there\. Does your DEFT_API_URL have the name of a service in a network of Docker that Email is in too\?$/);
      const maya = one.page();
      expect((await maya.ask('signInStart', { in: { way: 'page', browser: maya.browser } })).body.error.code).toBe('wrong-setting');
      expect(deft.calls).toEqual([]);
    }
  });
  test('it is looked at before each question, so a name that leads elsewhere later gets nothing either', async () => {
    const deft = await deftOf(), url = 'https://team.example', port = new URL(deft.url).port;
    let address = '127.0.0.1';
    Object.assign(deft.behaviour, { goesBy: url, pages: url });
    const one = await rig({ deft, config: { deft: { url, api: `http://deft:${port}` }, net: { lookup: async () => [{ address, family: 4 }] } } }), maya = one.page();
    open.push(one);
    const consent = new URL((await maya.ask('signInStart', { in: { way: 'page', browser: maya.browser } })).body.url), back = await deft.agree(`${deft.url}${consent.pathname}${consent.search}`, 'u_maya'), calls = deft.calls.length;
    address = '93.184.215.14';
    expect((await maya.ask('signInFinish', { in: { code: back.searchParams.get('code'), state: back.searchParams.get('state'), browser: maya.browser } })).body.error.code).toBe('wrong-setting');
    expect(deft.calls).toHaveLength(calls);
  });
  test('whether it may still be asked is looked at after the name was, right before the question leaves', async () => {
    const deft = await deftOf(), url = 'https://team.example', port = new URL(deft.url).port, order: string[] = [];
    Object.assign(deft.behaviour, { goesBy: url, pages: url });
    const one = await rig({ deft, config: { deft: { url, api: `http://deft:${port}` }, net: { lookup: async () => { order.push('name'); return [{ address: '127.0.0.1', family: 4 }]; } } } });
    open.push(one);
    await one.signIn('u_maya');
    order.length = 0;
    const calls = deft.calls.length, person = one.person('u_maya');
    await expect(one.deps.auth.call(person, 'project_list', {}, () => { order.push('look'); throw new Error('not any more'); })).rejects.toThrow('not any more');
    expect(order.slice(-2)).toEqual(['name', 'look']);
    expect(deft.calls.slice(calls).filter((it) => it.what === 'project_list')).toEqual([]);
  });
  test('a proxy that has no answer to what Deft goes by, and passes on the rest, stops nobody', async () => {
    const { deft, one, url } = await beside('127.0.0.1');
    deft.behaviour.saysNothing = true;
    const maya = one.page(), consent = new URL((await maya.ask('signInStart', { in: { way: 'page', browser: maya.browser } })).body.url);
    expect([consent.origin, consent.searchParams.get('resource')]).toEqual([url, `${url}/api/mcp/v1`]);
    const back = await deft.agree(`${deft.url}${consent.pathname}${consent.search}`, 'u_maya');
    expect((await maya.ask('signInFinish', { in: { code: back.searchParams.get('code'), state: back.searchParams.get('state'), browser: maya.browser } })).status).toBe(200);
  });
  test('of a Deft on this machine it is not known what it goes by, so nobody is sent to it with a wrong name', async () => {
    const { deft, one } = await beside('127.0.0.1', { url: 'http://localhost:3000' });
    deft.behaviour.saysNothing = true;
    const maya = one.page();
    expect((await maya.ask('signInStart', { in: { way: 'page', browser: maya.browser } })).body.error.code).toBe('deft-away');
  });
  test('an API that has a name of its own on the internet is named in the log', async () => {
    const deft = await deftOf(), url = 'https://team.example', port = new URL(deft.url).port;
    Object.assign(deft.behaviour, { goesBy: 'https://api.team.example', pages: url });
    const one = await rig({ deft, config: { deft: { url, api: `http://deft:${port}` }, net: { lookup: async () => [{ address: '127.0.0.1', family: 4 }] } } });
    open.push(one);
    expect(await said(one)).toBe('Deft at https://team.example says that its API is at https://api.team.example. Set DEFT_API_URL to that, and start Email again.');
  });
  test('another Deft than the one people open is not taken for it', async () => {
    const { one } = await beside('127.0.0.1', { url: 'https://team.example', pages: 'https://other.example' });
    expect(await said(one)).toBe('Deft at https://team.example says that people open it at https://other.example. Set DEFT_URL to that, and start Email again.');
  });
});

describe('the log says at the start what is wrong with the address', () => {
  test('nobody is there, or no such name', async () => {
    const deft = await deftOf();
    expect(await said(await start(deft, 'http://127.0.0.1:1'))).toBe('Deft does not answer at http://127.0.0.1:1. Is it running? Look at DEFT_URL. Until it answers nobody can sign in.');
    expect(await said(await start(deft, 'https://no-such-deft.invalid'))).toContain('Deft does not answer at https://no-such-deft.invalid. ');
    expect(await said(await start(deft, deft.url, 'http://127.0.0.1:1'))).toContain('Look at DEFT_URL and DEFT_API_URL.');
  });
  test('something else is there, or a proxy that passes only half of Deft on', async () => {
    const shop = await site(() => [200, '<h1>A shop</h1>']);
    expect(await said(await start(await deftOf(), shop))).toBe(`What answers at ${shop} does not say that it is Deft. Look at DEFT_URL. When it is right, the proxy before your Deft must pass /.well-known, /api, /oauth/register, /oauth/token and /oauth/revoke on to its API, and /oauth/authorize to its pages.`);
  });
  test('Deft goes by another address', async () => {
    const deft = await deftOf(), other: string = await site(() => [200, JSON.stringify({ issuer: 'https://team.example', authorization_endpoint: 'https://team.example/oauth/authorize' }), { 'Content-Type': 'application/json' }]);
    expect(await said(await start(deft, other))).toBe(`Deft at ${other} says that people open it at https://team.example. Set DEFT_URL to that, and start Email again.`);
  });
});
