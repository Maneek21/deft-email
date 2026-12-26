/** Saved replies: whose they are, what is kept of them, and in which order. */
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { Reply } from '../../shared/types.ts';
import { rig, until, type Page, type Rig } from '../../test/help/server.ts';
import { KEPT } from '../auth/tidy.ts';
import { cleanReply } from '../content/reply.ts';

let one: Rig, maya: Page, hanne: Page, hello: string;
beforeEach(async () => {
  one = await rig();
  maya = await one.signIn('u_maya'); hanne = await one.signIn('u_hanne');
  hello = one.connect('u_maya', 'hello@studio.example').id;
  one.share(hello, 'u_hanne', 'reply');
});
afterEach(() => one.stop());
const all = async (page = maya): Promise<Reply[]> => (await page.ask('replies')).body.replies, names = async (page = maya) => (await all(page)).map((it) => it.name);
const add = async (name: string, more: object = {}, page = maya) => { const { status, body } = await page.ask('newReply', { in: { key: randomUUID(), name, html: `<p>${name}.</p>`, mailbox: null, ...more } }); return { status, body: body as Reply & { error?: { code: string } } }; };

describe('mine', () => {
  test('they are there for me and for nobody else, in the order I give them', async () => {
    const [hours, , thanks] = [await add('Hours'), await add('Way to us'), await add('Thanks')];
    expect(await names()).toEqual(['Hours', 'Way to us', 'Thanks']);
    expect(await names(hanne)).toEqual([]);
    await maya.ask('changeReply', { params: { id: thanks.body.id }, in: { before: hours.body.id } });
    expect(await names()).toEqual(['Thanks', 'Hours', 'Way to us']);
    await maya.ask('changeReply', { params: { id: thanks.body.id }, in: { before: null } });
    expect(await names()).toEqual(['Hours', 'Way to us', 'Thanks']);
    expect((await maya.ask('changeReply', { params: { id: hours.body.id }, in: { name: ' Opening hours ', html: '<p>Nine to <b>five</b>.</p>', seen: hours.body.version } })).body).toMatchObject({ name: 'Opening hours', html: '<p>Nine to <b>five</b>.</p>', mayChange: true });
    // Thrown away, and put back where it stood.
    await maya.ask('dropReply', { params: { id: hours.body.id }, in: { seen: (await all()).find((it) => it.id === hours.body.id)!.version } });
    expect(await names()).toEqual(['Way to us', 'Thanks']);
    await add('Hours', { before: (await all())[0]!.id });
    expect(await names()).toEqual(['Hours', 'Way to us', 'Thanks']);
  });
  test('nobody else can change one, and it looks as if it was not there', async () => {
    const { body } = await add('Hours');
    for (const route of ['changeReply', 'dropReply'] as const) expect((await hanne.ask(route, { params: { id: body.id }, in: { name: 'x' } })).status).toBe(404);
    expect(await names()).toEqual(['Hours']);
  });
  test('the same press twice makes one, and an empty one is refused', async () => {
    const key = randomUUID(), [first, second] = [await add('Hours', { key }), await add('Hours', { key })];
    expect([second.body.id, (await all()).length]).toEqual([first.body.id, 1]);
    expect((await add('Nothing', { html: '<p> &nbsp;<br></p>' })).body.error!.code).toBe('no-text');
  });
  test('every page of mine hears of a change, and pages of others do not', async () => {
    const { event } = (await maya.ask('me')).body, mine = await maya.listen(event), theirs = await hanne.listen(event);
    await add('Hours');
    expect((await mine.next())!.event).toEqual({ is: 'replies' });
    await add('For all', { mailbox: hello });
    expect((await theirs.next())!.event).toEqual({ is: 'replies' });
    await Promise.all([mine.stop(), theirs.stop()]);
  });
});

describe('for everybody in a mailbox', () => {
  test('whoever manages it keeps them, whoever sends from it calls them, and whoever only reads gets none', async () => {
    await add('My own'); await add('Prices', { mailbox: hello });
    expect((await all(hanne)).map(({ name, mailbox, mayChange }) => [name, mailbox, mayChange])).toEqual([['Prices', hello, false]]);
    expect((await all()).map(({ name, mayChange }) => [name, mayChange])).toEqual([['My own', true], ['Prices', true]]);
    expect((await add('Mine for all', { mailbox: hello }, hanne)).status).toBe(404);
    const [{ id }] = await all(hanne) as [Reply];
    expect((await hanne.ask('changeReply', { params: { id }, in: { name: 'x' } })).status).toBe(404);
    one.share(hello, 'u_hanne', 'manage');
    expect((await hanne.ask('changeReply', { params: { id }, in: { name: 'New prices', seen: (await all(hanne))[0]!.version } })).status).toBe(200);
    for (const may of ['read', 'sort'] as const) { one.share(hello, 'u_hanne', may); expect(await names(hanne)).toEqual([]); }
  });
  test('whoever looks after the mailbox no more gets nothing of it, also not with the key of one they made', async () => {
    one.share(hello, 'u_hanne', 'manage');
    const key = randomUUID(), { body } = await add('Prices', { mailbox: hello, key }, hanne);
    await maya.ask('changeReply', { params: { id: body.id }, in: { html: '<p>New ones.</p>', seen: body.version } });
    one.share(hello, 'u_hanne', 'read');
    const again = await add('Prices', { key }, hanne);
    expect([again.status, JSON.stringify(again.body).includes('New ones')]).toEqual([404, false]);
  });
  test('the words of somebody else are not written over and not thrown away by a person who has not seen them', async () => {
    one.share(hello, 'u_hanne', 'manage');
    const { body: first } = await add('Prices', { mailbox: hello }), change = (page: Page, more: object) => page.ask('changeReply', { params: { id: first.id }, in: more });
    const { body: theirs } = await change(hanne, { html: '<p>Theirs.</p>', seen: first.version });
    expect(theirs.version).toBeGreaterThan(first.version);
    expect((await change(maya, { html: '<p>Mine.</p>', seen: first.version })).body.error).toMatchObject({ code: 'changed-since', text: 'Somebody has changed this reply meanwhile.' });
    expect((await maya.ask('dropReply', { params: { id: first.id }, in: { seen: first.version } })).status).toBe(409);
    // Whoever does not say what they saw has not seen it.
    expect([(await change(maya, { html: '<p>Mine.</p>' })).status, (await maya.ask('dropReply', { params: { id: first.id } })).status]).toEqual([409, 409]);
    expect((await all())[0]!.html).toBe('<p>Theirs.</p>');
    // The answer was lost, and the same press comes once more. Its place in the list is no word of anybody.
    expect((await change(hanne, { html: '<p>Theirs.</p>', seen: first.version })).body.version).toBe(theirs.version);
    expect((await change(maya, { before: null, seen: first.version })).status).toBe(200);
    expect((await change(maya, { html: '<p>Mine.</p>', seen: theirs.version })).body.html).toBe('<p>Mine.</p>');
    expect((await maya.ask('dropReply', { params: { id: first.id }, in: { seen: (await all())[0]!.version } })).status).toBe(200);
    expect(await names()).toEqual([]);
  });
  test('they go with the mailbox, and one that nobody else uses has none', async () => {
    const alone = one.connect('u_maya', 'maya@studio.example').id;
    expect((await add('Prices', { mailbox: alone })).body.error!.code).toBe('not-shared');
    await add('Prices', { mailbox: hello }); await add('My own');
    await maya.ask('removeMailbox', { params: { id: hello } });
    expect(await names()).toEqual(['My own']);
  });
  test('thirty days after somebody was refused theirs are thrown away, and those for a mailbox stay', async () => {
    await add('Hers', {}, hanne);
    one.share(hello, 'u_hanne', 'manage');
    await add('Prices', { mailbox: hello }, hanne);
    const id = one.person('u_hanne');
    one.deft.remove('u_hanne');
    // The server has heard of it, and that was long ago.
    await one.deps.auth.check(id, 'send').catch(() => {});
    one.store.db.prepare("UPDATE people SET standing = 'refused', refused_at = ? WHERE id = ?").run(one.now() - KEPT - 1000, id);
    const { session, server } = maya;
    await one.restart(); maya = one.page(session); maya.server = server;
    await until(() => !one.store.db.prepare('SELECT 1 FROM replies WHERE person = ? AND mailbox IS NULL').get(id), 'they were kept');
    expect(await names()).toEqual(['Prices']);
  });
});

test('an agent with the right to draft reads them and changes none; without it, it reads none', async () => {
  await add('My own'); await add('Prices', { mailbox: hello });
  const helper = one.inside(one.agent('u_maya', ['draft'], [hello]).key), reader = one.inside(one.agent('u_maya', ['read'], [hello]).key), other = one.inside(one.agent('u_maya', ['draft'], []).key);
  for (const page of [helper, reader, other]) page.server = maya.server;
  expect((await all(helper)).map(({ name, mayChange }) => [name, mayChange])).toEqual([['My own', false], ['Prices', false]]);
  expect(await names(other)).toEqual(['My own']);
  expect((await reader.ask('replies')).status).toBe(403);
  const [{ id }] = await all() as [Reply];
  expect((await helper.ask('newReply', { in: { key: randomUUID(), name: 'x', html: '<p>x</p>', mailbox: null } })).status).toBe(403);
  for (const route of ['changeReply', 'dropReply'] as const) expect((await helper.ask(route, { params: { id }, in: { name: 'x' } })).status).toBe(403);
  expect(await names()).toEqual(['My own', 'Prices']);
});

test('what is kept is clean: words, looks, links and small pictures, and nothing that runs, loads or follows', () => {
  const dot = 'data:image/png;base64,iVBORw0KGgo=';
  const kept = cleanReply(`<p onclick="x()">Hi {first name}, <b>bold</b> <a href="https://studio.example/way">the way</a></p><script>x()</script><img src="${dot}" alt="Map"><img src="https://tracker.example/1.png"><div style="background-image: url(https://tracker.example/2.png); color: #336699">blue</div><table background="https://tracker.example/3.png"><tr><td>cell</td></tr></table><a href="javascript:x()">no</a><ul><li>one</li></ul>`);
  expect(kept).toContain('Hi {first name}, <b>bold</b>');
  expect(kept).toMatch(/<a [^>]*href="https:\/\/studio\.example\/way"/);
  expect(kept).toContain(`src="${dot}"`);
  expect(kept).toContain('<ul><li>one</li></ul>');
  expect(kept).toContain('color:#336699');
  expect(kept).not.toMatch(/script|onclick|tracker|javascript/i);
  // Cleaned once more it is the same, however often it is changed.
  expect(cleanReply(kept)).toBe(kept);
  expect(['<p><br></p>', '<img src="https://tracker.example/1.png">', '<img src="data:image/svg+xml,<svg/>">', '<img src="data:image/svg+xml,<svg/>" alt="src=">'].map(cleanReply)).toEqual(['', '', '', '']);
  expect(cleanReply(`<img src="${dot}">`)).toContain(dot);
});
