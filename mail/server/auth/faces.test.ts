/** The pictures of people: from our own Deft only, small, really a picture, and given out under an address of our own. */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { rig, until, type Page, type Rig } from '../../test/help/server.ts';

const DAY = 24 * 60 * 60_000;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC', 'base64');
/** The same, with a few bytes behind its end. */
const other = (size: number) => new Uint8Array(Buffer.concat([PNG, Buffer.alloc(size, 1)]));
let one: Rig, foreign: Server, asked = 0, away = '';
beforeEach(async () => {
  one = await rig();
  asked = 0; foreign = createServer((_, say) => { asked++; say.setHeader('Content-Type', 'image/png'); say.end(PNG); });
  await new Promise<void>((go) => foreign.listen(0, '127.0.0.1', go));
  away = `http://127.0.0.1:${(foreign.address() as AddressInfo).port}/face.png`;
  one.deft.teams.push({ id: 't_all', workspace: 'w_studio', name: 'Everybody', members: ['u_maya', 'u_jonas', 'u_hanne'] });
  one.deft.pictures.set('/avatars/maya.png', new Uint8Array(PNG)).set('/avatars/jonas.png', other(9));
});
afterEach(async () => { await one.stop(); foreign.closeAllConnections(); foreign.close(); });

const named = (id: string, said: string | undefined) => { one.deft.people.find((person) => person.id === id)!.avatar_url = said; };
const fetched = () => one.deft.calls.filter((call) => call.what === 'picture').map((call) => call.args);
const mine = async (page: Page) => (await page.ask('me')).body.person.picture as string | null;
const get = (page: Page, address: string) => fetch(page.base + address);

test('a person has the picture that Deft names, under an address of this server', async () => {
  named('u_maya', '/avatars/maya.png');
  const maya = await one.signIn('u_maya'), address = (await mine(maya))!;
  expect(address).toMatch(/^\/api\/signed\//);
  const answer = await get(maya, address);
  expect([answer.status, answer.headers.get('content-type'), answer.headers.get('cache-control'), Buffer.from(await answer.arrayBuffer()).equals(PNG)]).toEqual([200, 'image/png', 'private, max-age=86400', true]);
  // Deft was asked for it once, and not told by whom.
  expect(fetched()).toEqual([{ path: '/avatars/maya.png', asks: null }]);
  // The browser may keep it: until tomorrow the address is the same.
  expect(await mine(maya)).toBe(address);
  const jonas = await one.signIn('u_jonas');
  expect(await mine(jonas)).toBe(null);
  expect(fetched()).toHaveLength(1);
  // It is kept, and what is here already is not fetched again.
  await one.restart();
  await one.signIn('u_hanne');
  expect((await get(one.page(maya.session), address)).status).toBe(200);
  expect(fetched()).toHaveLength(1);
});

test('colleagues are shown with theirs, a guest gets only their own', async () => {
  named('u_jonas', '/avatars/jonas.png');
  const maya = await one.signIn('u_maya'), found = (await maya.ask('places')).body.people.find((person: { id: string }) => person.id === 'u_jonas');
  expect(Buffer.from(await (await get(maya, found.picture)).arrayBuffer()).equals(Buffer.from(other(9)))).toBe(true);
  const gil = await one.signIn('u_gil');
  expect((await gil.ask('places')).body.people.map((person: { id: string; picture: string | null }) => [person.id, person.picture])).toEqual([['u_gil', null]]);
  // With the session its addresses end.
  await maya.ask('signOut');
  expect((await get(maya, found.picture)).status).toBe(401);
});

test('nothing foreign is asked, not even by a detour, and only a small real picture is taken', async () => {
  one.deft.pictures.set('/avatars/detour.png', away).set('/avatars/words.png', new Uint8Array(Buffer.from('<html>no</html>'))).set('/avatars/big.png', other(600_000));
  for (const said of [away, '//127.0.0.1:1/face.png', 'file:///etc/hostname', '/avatars/detour.png', '/avatars/words.png', '/avatars/big.png', '/avatars/none.png', 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', `data:image/png;base64,${Buffer.from(other(600_000)).toString('base64')}`, 'nonsense://', '']) {
    named('u_maya', said);
    one.clock.ahead += DAY + 1000;
    const maya = await one.signIn('u_maya');
    expect([said.slice(0, 40), await mine(maya)]).toEqual([said.slice(0, 40), null]);
  }
  expect(asked).toBe(0);
  // One that stands in the address itself is there already.
  named('u_maya', `data:image/png;base64,${PNG.toString('base64')}`);
  one.clock.ahead += DAY + 1000;
  const maya = await one.signIn('u_maya');
  expect((await get(maya, (await mine(maya))!)).status).toBe(200);
});

test('on one\u2019s own computer the pages and the API of Deft have two addresses, and a picture may lie at either', async () => {
  const pages = createServer((_, say) => { say.writeHead(404, { 'Content-Security-Policy': `connect-src 'self' ${one.deft.url}` }).end(); });
  await new Promise<void>((go) => pages.listen(0, '127.0.0.1', go));
  const url = `http://127.0.0.1:${(pages.address() as AddressInfo).port}`, two = await rig({ deft: one.deft, config: { deft: { url, api: url } } });
  try {
    one.deft.behaviour.pages = url;
    named('u_maya', `${one.deft.url}/avatars/maya.png`);
    expect(await mine(await two.signIn('u_maya'))).not.toBe(null);
    named('u_maya', away);
    two.clock.ahead += DAY + 1000;
    expect(await mine(await two.signIn('u_maya'))).toBe(null);
    expect(asked).toBe(0);
  } finally { await two.stop(); pages.closeAllConnections(); pages.close(); }
});

test('a new picture takes the place of the old one, and one that was taken away is thrown away', async () => {
  named('u_maya', '/avatars/maya.png');
  const first = await mine(await one.signIn('u_maya'));
  named('u_maya', '/avatars/jonas.png');
  one.clock.ahead += DAY + 1000;
  const second = await one.signIn('u_maya'), now = (await mine(second))!;
  expect(now).not.toBe(first);
  expect((await (await get(second, now)).arrayBuffer()).byteLength).toBe(PNG.length + 9);
  named('u_maya', undefined);
  one.clock.ahead += DAY + 1000;
  expect(await mine(await one.signIn('u_maya'))).toBe(null);
  expect(one.store.db.prepare('SELECT count(*) FROM faces').pluck().get()).toBe(0);
});

test('without an answer about pictures one signs in all the same, keeps the one that is here, and it is asked again', async () => {
  named('u_maya', '/avatars/maya.png');
  one.deft.behaviour.door = { tool: 'team_list', status: 500 };
  const maya = await one.signIn('u_maya');
  expect(await mine(maya)).toBe(null);
  one.clock.ahead += 61 * 60_000;
  await maya.ask('me');
  await until(async () => (await mine(maya)) !== null);
  one.deft.behaviour.door = { tool: 'team_get', status: 500 };
  one.clock.ahead += DAY + 1000;
  expect(await mine(await one.signIn('u_maya'))).not.toBe(null);
});
