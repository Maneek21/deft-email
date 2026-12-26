import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { rig, until, type Rig } from '../../test/help/server.ts';
import { newMail } from '../../test/help/store.ts';
import type { Refusal } from '../http.ts';
import { TOOLS } from './deft.ts';

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
let one: Rig;
beforeEach(async () => { one = await rig(); });
afterEach(async () => { await one.stop(); });
const code = async (work: Promise<unknown>) => work.then(() => 'fine', (error: Refusal) => error.code);
const pings = () => one.deft.calls.filter((call) => call.what === 'ping').length;

describe('signing in with Deft', () => {
  test('gives a session, and `me` says who Deft says it is', async () => {
    const maya = await one.signIn('u_maya'), me = await maya.ask('me');
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({
      person: { id: 'u_maya', name: 'Maya Lindqvist', email: 'maya@studio.example' }, workspace: { id: 'w_studio', name: 'Studio', url: one.deft.url }, role: 'member', mailboxes: [], labels: [],
      settings: { undoSeconds: 10, pictures: 'ask', theme: 'system', notify: 'needs' },
    });
    expect(me.headers.has('set-cookie')).toBe(false);
  });
  test('goes only to the configured Deft, asks only for the basic permissions, and proves itself', async () => {
    const page = one.page(), { body } = await page.ask('signInStart', { in: { way: 'page', browser: page.browser, deft: 'https://evil.example' } });
    const url = new URL(body.url), asked = Object.fromEntries(url.searchParams);
    expect(url.origin).toBe(one.deft.url);
    expect(asked).toMatchObject({ scope: 'read:workspace read:tasks read:wiki write:tasks write:wiki offline_access', code_challenge_method: 'S256', redirect_uri: 'http://localhost:8790/signed-in', resource: `${one.deft.url}/api/mcp/v1` });
    expect(asked.code_challenge).toHaveLength(43);
  });
  test('makes itself known to Deft once', async () => {
    await one.signIn('u_maya');
    await one.signIn('u_jonas');
    await one.restart();
    await one.signIn('u_maya');
    expect(one.deft.calls.filter((call) => call.what === 'register').length).toBe(1);
  });
  test('a sign-in works once, only in the browser that began it, and only for ten minutes', async () => {
    const page = one.page(), begin = async () => {
      const { body } = await page.ask('signInStart', { in: { way: 'page', browser: page.browser } }), back = await one.deft.agree(body.url, 'u_maya');
      return { code: back.searchParams.get('code'), state: back.searchParams.get('state'), browser: page.browser };
    };
    const good = await begin();
    expect((await page.ask('signInFinish', { in: good })).status).toBe(200);
    expect((await page.ask('signInFinish', { in: good })).body.error.code).toBe('sign-in-over');
    const stolen = await begin();
    expect((await page.ask('signInFinish', { in: { ...stolen, browser: one.page().browser } })).body.error.code).toBe('sign-in-over');
    // The attempt has used it up.
    expect((await page.ask('signInFinish', { in: stolen })).body.error.code).toBe('sign-in-over');
    const late = await begin();
    one.clock.ahead += 11 * MINUTE;
    expect((await page.ask('signInFinish', { in: late })).body.error.code).toBe('sign-in-over');
    expect((await page.ask('signInFinish', { in: { ...late, state: 'made-up' } })).body.error.code).toBe('sign-in-over');
  });
  test('nobody can fill the server with sign-ins that never end', async () => {
    const { auth } = one.deps, begin = (browser: string) => auth.begin({ purpose: 'x', browser, person: null, data: 1 });
    const first = begin('first');
    one.store.db.transaction(() => { for (let i = 0; i < 5010; i++) begin('many'); })();
    expect(one.store.db.prepare('SELECT count(*) FROM begun').pluck().get()).toBeLessThanOrEqual(5001);
    expect(() => auth.end({ purpose: 'x', browser: 'first', state: first })).toThrow();
    expect(auth.end({ purpose: 'x', browser: 'last', state: begin('last') })).toEqual({ person: null, data: 1 });
  });
  test('inside Deft’s own page it says that this is not possible yet', async () => {
    const page = one.page();
    expect((await page.ask('signInStart', { in: { way: 'frame', browser: page.browser } })).body.error.code).toBe('not-yet');
  });
  test('a member knows everybody in the workspace, a guest only themselves', async () => {
    await one.signIn('u_maya');
    const people = (deftPerson: string) => one.deps.auth.colleagues(one.deps.auth.person(one.person(deftPerson))!).map((person) => person.deftPerson).sort();
    expect(people('u_maya')).toEqual(['u_gil', 'u_hanne', 'u_jonas', 'u_maya']);
    // Deft shows a guest only some people. This server does not show them more.
    await one.signIn('u_gil');
    expect(people('u_gil')).toEqual(['u_gil']);
  });
  test('somebody Deft no longer lists is no colleague any more', async () => {
    await one.signIn('u_maya');
    const maya = one.deps.auth.person(one.person('u_maya'))!;
    expect(one.deps.auth.colleague(maya, 'u_jonas')).toMatchObject({ name: 'Jonas Weber' });
    one.deft.remove('u_jonas');
    await one.signIn('u_maya');
    expect(one.deps.auth.colleague(maya, 'u_jonas')).toBeNull();
  });
});

describe('one server belongs to one workspace', () => {
  const rows = (table: string) => one.store.db.prepare(`SELECT count(*) FROM ${table}`).pluck().get() as number;
  const strangers = () => one.store.db.prepare("SELECT count(*) FROM people WHERE workspace <> 'w_studio'").pluck().get();
  const about = (words: string) => one.lines.filter((line) => line.includes(words));
  const again = async (change: Partial<Rig['config']>) => { await one.stop(); one = await rig({ config: change }); };

  test('on this machine it takes the workspace of the first sign-in, says so once, and refuses everybody else', async () => {
    await one.signIn('u_maya');
    expect(about('w_studio')).toHaveLength(1);
    await expect(one.signIn('u_priya')).rejects.toThrow(/another-workspace.*belongs to another workspace/);
    expect([strangers(), rows('sessions'), rows('grants')]).toEqual([0, 1, 1]);
    await until(() => one.deft.living('u_priya') === 0, 'the tokens were not given back');
    await one.signIn('u_jonas');
    await one.restart();
    await expect(one.signIn('u_priya')).rejects.toThrow('another-workspace');
    expect(about('w_studio')).toHaveLength(1);
  });
  test('two first sign-ins at the same moment: one workspace gets in, and nothing of the other is kept', async () => {
    let waiting = 0, go = () => {};
    const both = new Promise<void>((done) => { go = done; });
    one.deft.behaviour.meanwhile = (what) => { if (what !== 'platform_context') return; if (++waiting === 2) go(); return both; };
    const done = await Promise.allSettled([one.signIn('u_maya'), one.signIn('u_priya')]);
    expect(done.map((one_) => one_.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(one.store.db.prepare('SELECT count(DISTINCT workspace) FROM people').pluck().get()).toBe(1);
    const out = done[0]!.status === 'rejected' ? 'u_maya' : 'u_priya';
    await until(() => one.deft.living(out) === 0, 'the tokens were not given back');
  });
  test('with a public address it lets nobody in before it is told its workspace, and says which value to set', async () => {
    await again({ url: 'https://email.studio.example' });
    expect(about('DEFT_EMAIL_WORKSPACE')).toHaveLength(1);
    await expect(one.signIn('u_maya')).rejects.toThrow(/DEFT_EMAIL_WORKSPACE to w_studio/);
    expect([rows('people'), rows('sessions'), rows('grants'), one.store.meta('workspace')]).toEqual([0, 0, 0, null]);
    await until(() => one.deft.living('u_maya') === 0, 'the tokens were not given back');
    one.config.workspace = 'w_studio';
    await one.restart();
    await one.signIn('u_maya');
    await expect(one.signIn('u_priya')).rejects.toThrow('another-workspace');
    // Without the setting it is closed again, also for those who were in.
    const maya = await one.signIn('u_maya');
    one.config.workspace = null;
    await one.restart();
    expect((await one.page(maya.session).ask('me')).body.error.code).toBe('sign-in');
    await expect(one.signIn('u_maya')).rejects.toThrow(/DEFT_EMAIL_WORKSPACE to w_studio/);
    await expect(one.signIn('u_priya')).rejects.toThrow('another-workspace');
  });
  test('with an address of this machine it lets nobody in either while it listens to others too', async () => {
    await again({ host: '0.0.0.0' });
    expect(about('DEFT_EMAIL_WORKSPACE')).toHaveLength(1);
    await expect(one.signIn('u_maya')).rejects.toThrow(/DEFT_EMAIL_WORKSPACE to w_studio/);
    expect(rows('people')).toBe(0);
  });
  test('a setting that differs from what is kept stops the start', async () => {
    await one.signIn('u_maya');
    one.config.workspace = 'w_harbour';
    await expect(one.restart()).rejects.toThrow(/belongs to the workspace w_studio.*DEFT_EMAIL_WORKSPACE/);
    one.config.workspace = 'w_studio';
    await one.restart();
  });
  test('sessions and keys of another workspace count for nothing', async () => {
    const maya = await one.signIn('u_maya'), { key } = one.agent('u_maya', ['read'], [one.connect('u_maya', 'maya@studio.example').id]);
    const who = await one.deps.auth.who(new Request('http://x/', { headers: { Authorization: `Bearer ${maya.session}` } }), 'me', {});
    one.store.setMeta('workspace', 'w_harbour');
    expect([(await maya.ask('me')).body.error.code, (await one.page(key).ask('me')).body.error.code]).toEqual(['sign-in', 'sign-in']);
    expect(one.deps.auth.alive(who!)).toBe(false);
    expect(await code(one.deps.auth.check(who!.person.id, 'work'))).toBe('sign-in');
  });
});

describe('the session', () => {
  test('is kept only as a hash, lasts thirty days from the last use, and ends with sign-out', async () => {
    const maya = await one.signIn('u_maya'), row = one.store.db.prepare('SELECT * FROM sessions').get() as { id: string };
    expect(JSON.stringify(row)).not.toContain(maya.session);
    expect(maya.session!.length).toBeGreaterThan(43);
    for (let i = 0; i < 3; i++) { one.clock.ahead += 20 * DAY; expect((await maya.ask('me')).status).toBe(200); }
    one.clock.ahead += 31 * DAY;
    expect((await maya.ask('me')).body.error.code).toBe('sign-in');
    const again = await one.signIn('u_maya');
    expect((await again.ask('signOut')).body).toEqual({ ok: true });
    expect((await again.ask('me')).status).toBe(401);
  });
  test('settings are the person’s own and stay', async () => {
    const maya = await one.signIn('u_maya'), jonas = await one.signIn('u_jonas');
    expect((await maya.ask('settings', { in: { undoSeconds: 20 } })).body).toMatchObject({ undoSeconds: 20, theme: 'system' });
    expect((await maya.ask('settings', { in: { undoSeconds: 2 } })).body.error.code).toBe('not-understood');
    await one.restart();
    expect((await one.page(maya.session).ask('me')).body.settings.undoSeconds).toBe(20);
    expect((await one.page(jonas.session).ask('me')).body.settings.undoSeconds).toBe(10);
  });
  test('only the owner and admins see how the server is doing', async () => {
    const maya = await one.signIn('u_maya'), hanne = await one.signIn('u_hanne');
    expect((await maya.ask('server')).body.error.code).toBe('not-allowed');
    expect((await hanne.ask('server')).body).toMatchObject({ backup: { to: null, lastAt: null, problem: expect.stringContaining('No backup') as string }, restoredAt: null });
    // Made a member in Deft: seen within five minutes.
    one.deft.people.find((person) => person.id === 'u_hanne')!.role = 'member';
    one.clock.ahead += 6 * MINUTE;
    expect((await hanne.ask('server')).body.error.code).toBe('not-allowed');
  });
});

describe('Deft is asked again', () => {
  test('when the last yes is older than five minutes, once for many requests, and always before a send', async () => {
    const maya = await one.signIn('u_maya'), person = one.person('u_maya'), before = pings();
    await Promise.all(Array.from({ length: 5 }, () => maya.ask('me')));
    expect(pings()).toBe(before);
    one.clock.ahead += 5 * MINUTE + 1;
    await Promise.all(Array.from({ length: 5 }, () => maya.ask('me')));
    expect(pings()).toBe(before + 1);
    await one.deps.auth.check(person, 'work');
    expect(pings()).toBe(before + 1);
    await one.deps.auth.check(person, 'send');
    expect(pings()).toBe(before + 2);
  });

  test('a removed person: sessions, streams, signed addresses and keys end, sync is told, and nothing is deleted', async () => {
    await one.signIn('u_jonas');
    const maya = await one.signIn('u_maya'), { id } = one.connect('u_maya', 'maya@studio.example'), { key } = one.agent('u_maya', ['read'], [id]), person = one.person('u_maya');
    const stopped: unknown[] = [];
    one.deps.inside.on('stopped', (...what) => stopped.push(what));
    const who = await one.deps.auth.who(new Request('http://x/', { headers: { Authorization: `Bearer ${maya.session}` } }), 'me', {});
    const { address } = one.deps.auth.sign(who!, { message: `${id}.m1`, part: 'file:1' });
    const stream = await maya.listen((await maya.ask('me')).body.event);
    one.deft.remove('u_maya');
    expect(await code(one.deps.auth.check(person, 'send'))).toBe('refused');
    expect(await stream.next()).toMatchObject({ event: { is: 'signed-out', why: 'refused' } });
    expect(await stream.next()).toBeNull();
    expect((await maya.ask('me')).body.error.code).toBe('refused');
    expect((await one.page(key).ask('me')).status).toBe(401);
    expect((await fetch(one.running.url + address)).status).toBe(401);
    expect(stopped).toEqual([[person, 'refused']]);
    expect(one.store.mailbox(id)).not.toBeNull();
    // Let in again: a new sign-in works, the old session and the old key do not.
    one.deft.letIn('u_maya');
    const back = await one.signIn('u_maya');
    expect((await back.ask('me')).body.mailboxes.map((box: { id: string }) => box.id)).toEqual([id]);
    expect((await maya.ask('me')).status).toBe(401);
    expect((await one.page(key).ask('me')).status).toBe(401);
  });
  test('without a request of the person, an open stream notices within five minutes that they were removed', async () => {
    await one.signIn('u_jonas');
    const maya = await one.signIn('u_maya'), stream = await maya.listen((await maya.ask('me')).body.event);
    one.deft.remove('u_maya');
    one.clock.ahead += 5 * MINUTE + 1;
    // Anything that wakes the stream, here an event for somebody else.
    one.deps.events.say({ is: 'draft-gone', id: 'd' }, { person: one.person('u_jonas') });
    expect(await stream.next()).toMatchObject({ event: { is: 'signed-out', why: 'refused' } });
  });

  test('disconnected in Deft is not removed: it means "sign in again", and then all goes on', async () => {
    await one.signIn('u_jonas');
    const maya = await one.signIn('u_maya'), other = await one.signIn('u_maya'), person = one.person('u_maya');
    const stream = await maya.listen((await maya.ask('me')).body.event);
    one.deft.disconnect('u_maya');
    expect(await code(one.deps.auth.check(person, 'send'))).toBe('sign-in-again');
    expect(one.deps.auth.standing(person)).toBe('signed-out');
    expect(await stream.next()).toMatchObject({ event: { is: 'signed-out', why: 'ended' } });
    expect((await maya.ask('me')).body.error).toMatchObject({ code: 'sign-in-again', text: expect.stringContaining('scheduled mail wait') as string });
    expect(await code(one.deps.auth.check(person, 'work'))).toBe('sign-in-again');
    // With the old session still in the header, as a page does it.
    await one.signIn('u_maya', maya);
    expect((await other.ask('me')).status).toBe(200);
  });
});

describe('taken out of the workspace, or only signed out', () => {
  const sees = (what: string) => one.deft.calls.filter((call) => call.what === what).length;
  const stand = (deftPerson: string) => one.deps.auth.standing(one.person(deftPerson));
  const ask = (deftPerson: string, need: 'read' | 'work' | 'send' = 'send') => code(one.deps.auth.check(one.person(deftPerson), need));
  const told = () => { const all: unknown[] = []; one.deps.inside.on('stopped', (...what) => all.push(what)); return all; };
  const later = () => { one.clock.ahead += 6 * MINUTE; };

  test('Deft ends the grant in both cases. A colleague is asked, before anybody is told anything', async () => {
    await one.signIn('u_maya');
    await one.signIn('u_jonas');
    const stopped = told(), maya = one.person('u_maya');
    one.deft.remove('u_maya');
    expect([await ask('u_maya'), stopped]).toEqual(['refused', [[maya, 'refused']]]);
    one.deft.letIn('u_maya');
    await one.signIn('u_maya');
    one.deft.disconnect('u_maya');
    expect([await ask('u_maya'), stopped]).toEqual(['sign-in-again', [[maya, 'refused'], [maya, 'signed-out']]]);
  });
  test('the token of somebody who was taken out still lives: Deft says it in words, and nobody has to be asked', async () => {
    await one.signIn('u_maya');
    one.deft.removeButKeepTokens('u_maya');
    expect([await ask('u_maya'), sees('member_get')]).toEqual(['refused', 0]);
    // The same words also count when they come from the sign of life before a refresh. The refresh token is then not used.
    one.deft.letIn('u_maya');
    await one.signIn('u_maya');
    one.clock.ahead += HOUR - MINUTE;
    one.deft.removeButKeepTokens('u_maya');
    expect([await ask('u_maya', 'work'), sees('refresh'), stand('u_maya')]).toEqual(['refused', 0, 'refused']);
  });
  test('nobody to ask: signed out and nothing deleted. It is asked again when a colleague is next checked', async () => {
    const page = await one.signIn('u_maya'), { id } = one.connect('u_maya', 'maya@studio.example'), stopped = told(), maya = one.person('u_maya');
    // A guest is shown only some people, so a guest is nobody to ask.
    await one.signIn('u_gil');
    one.deft.remove('u_maya');
    expect([await ask('u_maya'), stopped, one.store.mailbox(id) !== null]).toEqual(['sign-in-again', [[maya, 'signed-out']], true]);
    later();
    expect(await ask('u_gil', 'work')).toBe('fine');
    expect(stand('u_maya')).toBe('signed-out');
    await one.signIn('u_jonas');
    later();
    expect(await ask('u_jonas', 'work')).toBe('fine');
    await until(() => stand('u_maya') === 'refused', 'nobody asked again');
    expect(stopped).toEqual([[maya, 'signed-out'], [maya, 'refused']]);
    expect((await page.ask('me')).body.error.code).toBe('refused');
  });
  test('no answer about them, or an answer to somebody who has become a guest, is not a no', async () => {
    for (const person of ['u_maya', 'u_jonas']) await one.signIn(person);
    one.deft.behaviour.meanwhile = (what, user) => { if (what === 'member_get' && user === 'u_jonas') throw new Error('Deft is broken'); };
    one.deft.remove('u_maya');
    expect([await ask('u_maya'), stand('u_maya')]).toEqual(['sign-in-again', 'signed-out']);
    one.deft.behaviour.meanwhile = null;
    one.deft.letIn('u_maya');
    await one.signIn('u_maya');
    one.deft.people.find((person) => person.id === 'u_jonas')!.role = 'guest';
    one.deft.disconnect('u_maya');
    expect([await ask('u_maya'), stand('u_maya')]).toEqual(['sign-in-again', 'signed-out']);
  });
  test('whoever signs in does not wait until Deft has said who has left', async () => {
    for (const person of ['u_maya', 'u_jonas']) await one.signIn(person);
    one.deft.behaviour.meanwhile = (what) => { if (what === 'member_get') throw new Error('Deft is broken'); };
    one.deft.remove('u_maya');
    expect([await ask('u_maya'), stand('u_maya')]).toEqual(['sign-in-again', 'signed-out']);
    // Two questions for each of them.
    one.deft.behaviour.meanwhile = (what) => (what === 'member_get' ? new Promise((done) => setTimeout(done, 2000)) : undefined);
    const at = performance.now();
    await one.signIn('u_jonas');
    expect(performance.now() - at).toBeLessThan(3000);
    await until(() => stand('u_maya') === 'refused', 'nobody was asked', 8000);
  });
  test('somebody who is missing in a full list of members is asked about, and refused only then. A cut list says nothing', async () => {
    for (const person of ['u_maya', 'u_jonas']) await one.signIn(person);
    // Nobody can be asked about her.
    one.deft.behaviour.meanwhile = (what, user) => { if (what === 'member_get' && one.deps.auth.standing(one.person('u_maya')) === 'signed-out' && user === 'u_jonas') throw new Error('Deft is broken'); };
    one.deft.disconnect('u_maya');
    expect(await ask('u_maya')).toBe('sign-in-again');
    await one.signIn('u_jonas');
    expect(stand('u_maya')).toBe('signed-out');
    one.deft.remove('u_maya');
    const many = Array.from({ length: 200 }, (_, i) => ({ id: `u_a${i}`, workspace: 'w_studio', name: `Aa ${i}`, email: `a${i}@studio.example`, role: 'member' as const, active: true }));
    one.deft.people.push(...many);
    await one.signIn('u_jonas');
    expect(stand('u_maya')).toBe('signed-out');
    one.deft.people.splice(-200);
    await one.signIn('u_jonas');
    expect(stand('u_maya')).toBe('signed-out');
    one.deft.behaviour.meanwhile = null;
    await one.signIn('u_jonas');
    expect(stand('u_maya')).toBe('refused');
  });
  test('the list of somebody who was made a guest between two questions is short, and refuses nobody', async () => {
    for (const person of ['u_maya', 'u_hanne', 'u_jonas']) await one.signIn(person);
    one.deft.disconnect('u_maya');
    expect(await ask('u_maya')).toBe('sign-in-again');
    const jonas = one.deps.auth.person(one.person('u_jonas'))!, colleagues = () => one.deps.auth.colleagues(jonas).map((person) => person.deftPerson).sort(), before = colleagues();
    // He is a member when he comes in and when Deft is asked for the workspace, and a guest when it lists the others.
    let asked = 0;
    one.deft.behaviour.meanwhile = (what, user) => { if (what === 'platform_context' && user === 'u_jonas' && ++asked === 2) one.deft.people.find((person) => person.id === 'u_jonas')!.role = 'guest'; };
    await one.signIn('u_jonas');
    expect([stand('u_maya'), colleagues()]).toEqual(['signed-out', before]);
    await new Promise((done) => setTimeout(done, 100));
    expect(stand('u_maya')).toBe('signed-out');
  });
  test('two who are taken out together do not wait for each other', async () => {
    for (const person of ['u_maya', 'u_jonas']) await one.signIn(person);
    for (const person of ['u_maya', 'u_jonas']) one.deft.remove(person);
    expect(await Promise.all([ask('u_maya'), ask('u_jonas')])).toEqual(['sign-in-again', 'sign-in-again']);
    await one.signIn('u_hanne');
    expect([stand('u_maya'), stand('u_jonas')]).toEqual(['refused', 'refused']);
  });
  test('somebody who signs in again while a colleague is asked about them stays in', async () => {
    const maya = await one.signIn('u_maya');
    await one.signIn('u_jonas');
    one.deft.remove('u_maya');
    one.deft.behaviour.meanwhile = async (what, user) => {
      if (what !== 'member_get' || user !== 'u_jonas') return;
      one.deft.behaviour.meanwhile = null;
      one.deft.letIn('u_maya');
      await one.signIn('u_maya', maya);
    };
    expect([await ask('u_maya'), stand('u_maya'), (await maya.ask('me')).status]).toEqual(['fine', 'in', 200]);
  });

  test('the same when it was not a refresh that failed, but the question itself', async () => {
    const maya = await one.signIn('u_maya');
    await one.signIn('u_jonas');
    // The access token is good for a refresh, and then it is not good for anything: the second question fails like the first.
    one.deft.behaviour.meanwhile = async (what, user) => {
      if (what === 'refresh') one.deft.expireAccess('u_maya');
      if (what !== 'member_get' || user !== 'u_jonas') return;
      one.deft.behaviour.meanwhile = null;
      await one.signIn('u_maya', maya);
    };
    one.deft.expireAccess('u_maya');
    expect([await ask('u_maya'), stand('u_maya')]).toEqual(['fine', 'in']);
  });
  test('a tool that is broken says nothing about the person', async () => {
    const maya = await one.signIn('u_maya');
    one.deft.behaviour.brokenTools = true;
    expect([await ask('u_maya'), stand('u_maya')]).toEqual(['deft-away', 'in']);
    later();
    expect((await maya.ask('me')).status).toBe(200);
    one.deft.behaviour.brokenTools = false;
    expect(await ask('u_maya')).toBe('fine');
  });

  test('a refusal takes all grants of the person along', async () => {
    const maya = await one.signIn('u_maya');
    await one.signIn('u_maya', maya, 'files');
    one.deft.removeButKeepTokens('u_maya');
    expect(await ask('u_maya')).toBe('refused');
    expect(one.store.db.prepare('SELECT count(*) FROM grants').pluck().get()).toBe(0);
  });
  test('a yes counts only when it could be written down, and a send looks again after waiting for a check that was under way', async () => {
    await one.signIn('u_maya');
    one.deft.behaviour.meanwhile = (what) => { if (what === 'ping') one.store.db.prepare("UPDATE people SET standing = 'refused'").run(); };
    expect(await ask('u_maya')).toBe('refused');
    one.deft.behaviour.meanwhile = null;
    await one.signIn('u_maya');
    later();
    one.deft.removeButKeepTokens('u_maya');
    const stopped = told(), before = pings();
    expect(await Promise.all([ask('u_maya', 'work'), ask('u_maya', 'send')])).toEqual(['refused', 'refused']);
    expect([stopped.length, pings() - before]).toEqual([1, 1]);
  });
  test('Deft goes by another address: a wrong setting, said as one, and nobody is signed out for it', async () => {
    const maya = await one.signIn('u_maya');
    one.deft.behaviour.otherAddress = true;
    expect([await ask('u_maya'), stand('u_maya')]).toEqual(['wrong-setting', 'in']);
    one.clock.ahead += 2 * HOUR;
    expect([await ask('u_maya'), stand('u_maya'), (await maya.ask('me')).status]).toEqual(['wrong-setting', 'in', 200]);
    expect(one.lines.filter((line) => line.includes('DEFT_API_URL'))).toHaveLength(1);
    await expect(one.signIn('u_jonas')).rejects.toThrow(/wrong-setting.*DEFT_URL/);
    one.deft.behaviour.otherAddress = false;
    expect(await ask('u_maya')).toBe('fine');
  });
  test('the grant is replaced or goes while its refresh is on its way: the new tokens go back to Deft, and the reason is the true one', async () => {
    const during = (work: () => unknown) => { one.clock.ahead += 2 * HOUR; one.deft.behaviour.meanwhile = async (what) => { if (what !== 'refresh') return; one.deft.behaviour.meanwhile = null; await work(); }; };
    await one.signIn('u_maya');
    during(() => one.signIn('u_maya'));
    expect(await ask('u_maya')).toBe('fine');
    await until(() => one.deft.living('u_maya') === 2, 'the tokens of the refresh were kept');
    during(() => { one.store.db.exec("DELETE FROM grants; UPDATE people SET standing = 'refused'"); });
    expect(await ask('u_maya')).toBe('refused');
    await until(() => one.deft.living('u_maya') === 0, 'the tokens of the refresh were kept');
    // The same for a grant that is only for files.
    const maya = await one.signIn('u_maya');
    await one.signIn('u_maya', maya, 'files');
    one.clock.ahead += 2 * HOUR;
    expect(await ask('u_maya')).toBe('fine');
    const before = one.deft.living('u_maya');
    one.deft.behaviour.meanwhile = (what) => { if (what === 'refresh') one.store.db.exec("DELETE FROM grants WHERE kind = 'files'"); };
    expect(await code(one.deps.auth.call(one.person('u_maya'), 'document_create', { title: 'x' }))).toBe('needs-files');
    await until(() => one.deft.living('u_maya') === before - 1, 'the tokens of the refresh were kept');
  });
});

describe('the session is looked at once more after everything that takes time', () => {
  /** Runs once, while the next answer to a ping is on its way. */
  const during = (work: () => unknown) => { one.clock.ahead += 6 * MINUTE; one.deft.behaviour.meanwhile = async (what) => { if (what !== 'ping') return; one.deft.behaviour.meanwhile = null; await work(); }; };
  const end = () => { one.store.db.exec('DELETE FROM sessions'); };

  test('after Deft was asked: no answer for a session or a key that ended meanwhile', async () => {
    const maya = await one.signIn('u_maya'), { id } = one.connect('u_maya', 'maya@studio.example'), { key } = one.agent('u_maya', ['read'], [id]);
    during(() => one.store.db.exec('UPDATE agents SET ended_at = 1'));
    expect(await code(one.deps.auth.agent(key, 'read'))).toBe('sign-in');
    during(end);
    expect((await maya.ask('me')).body.error.code).toBe('sign-in');
  });
  test('after Deft was asked for a signed address', async () => {
    const maya = await one.signIn('u_maya'), { id } = one.connect('u_maya', 'maya@studio.example');
    one.store.mail(id).put([newMail({ ref: 'x', text: 'Hello' })]);
    const file = one.store.mail(id), message = file.byRef('x')!.id;
    file.setPart(message, 'raw', new Uint8Array([1, 2, 3]));
    const { save } = (await maya.ask('source', { params: { id: message } })).body;
    expect((await fetch(one.running.url + save)).status).toBe(200);
    during(end);
    expect((await fetch(one.running.url + save)).status).toBe(401);
  });
  test('after Deft was asked for the event stream', async () => {
    const maya = await one.signIn('u_maya'), stream = await maya.listen((await maya.ask('me')).body.event);
    during(end);
    one.deps.events.say({ is: 'draft-gone', id: 'd' }, { person: one.person('u_maya') });
    expect(await stream.next()).toMatchObject({ event: { is: 'signed-out', why: 'ended' } });
    expect(await stream.next()).toBeNull();
  });
});

describe('the role', () => {
  const role = (id: string, now: 'owner' | 'admin' | 'member' | 'guest') => { one.deft.people.find((person) => person.id === id)!.role = now; };
  test('is as fresh as the yes of Deft, already in the answer that waited for it', async () => {
    const hanne = await one.signIn('u_hanne');
    role('u_hanne', 'guest');
    one.clock.ahead += 6 * MINUTE;
    expect((await hanne.ask('me')).body.role).toBe('guest');
    expect(one.deps.auth.colleagues(one.deps.auth.person(one.person('u_hanne'))!)).toHaveLength(1);
    // Every yes brings it along, also the one before a send.
    role('u_hanne', 'admin');
    await one.deps.auth.check(one.person('u_hanne'), 'send');
    expect((await hanne.ask('me')).body.role).toBe('admin');
  });
  test('and what is only for owners and admins is not shown on an old one', async () => {
    const hanne = await one.signIn('u_hanne');
    await one.deft.unreachable();
    one.clock.ahead += 6 * MINUTE;
    expect([(await hanne.ask('me')).status, (await hanne.ask('server')).body.error.code]).toEqual([200, 'deft-away']);
    await one.deft.reachable();
  });
  test('a time that lies in the future counts as old, for the role and for the list of members', async () => {
    const hanne = await one.signIn('u_hanne'), known = () => one.deps.auth.colleague(one.deps.auth.person(one.person('u_hanne'))!, 'u_jonas');
    one.clock.ahead -= 3 * HOUR;
    role('u_hanne', 'member');
    one.deft.remove('u_jonas');
    expect((await hanne.ask('me')).body.role).toBe('member');
    await until(() => known() === null, 'the list was not asked for');
  });
});

describe('refresh tokens work once', () => {
  test('many at the same time make one refresh', async () => {
    const maya = await one.signIn('u_maya');
    one.clock.ahead += 2 * HOUR;
    const answers = await Promise.all([...Array.from({ length: 6 }, () => maya.ask('me')), one.deps.auth.call(one.person('u_maya'), 'project_list', {})]);
    expect(answers.slice(0, 6).map((answer) => (answer as { status: number }).status)).toEqual([200, 200, 200, 200, 200, 200]);
    expect(one.deft.calls.filter((call) => call.what === 'refresh').length).toBe(1);
  });
  test('a token that Deft forgot early is refreshed and the question asked once more', async () => {
    await one.signIn('u_maya');
    one.deft.expireAccess('u_maya');
    expect(await one.deps.auth.call(one.person('u_maya'), 'project_list', {})).toHaveLength(2);
  });
  test('a lost answer means "sign in again", never "removed", and the token is not tried twice', async () => {
    await one.signIn('u_maya');
    one.clock.ahead += 2 * HOUR;
    one.deft.behaviour.loseRefreshAnswer = true;
    expect(await code(one.deps.auth.check(one.person('u_maya'), 'work'))).toBe('sign-in-again');
    expect(await code(one.deps.auth.check(one.person('u_maya'), 'work'))).toBe('sign-in-again');
    expect(one.deft.calls.filter((call) => call.what === 'refresh').length).toBe(1);
    expect(one.deps.auth.standing(one.person('u_maya'))).toBe('signed-out');
  });
  test('the server stopped in the middle of a refresh: the token counts as used', async () => {
    const maya = await one.signIn('u_maya');
    await one.restart(() => {});
    one.store.db.prepare("UPDATE grants SET state = 'refreshing'").run();
    await one.restart();
    const page = one.page(maya.session);
    expect((await page.ask('me')).body.error.code).toBe('sign-in-again');
    expect(one.deft.calls.filter((call) => call.what === 'refresh').length).toBe(0);
  });
  test('a Deft that was never reached did not use the token', async () => {
    await one.signIn('u_maya');
    one.clock.ahead += 2 * HOUR;
    await one.deft.unreachable();
    expect(await code(one.deps.auth.check(one.person('u_maya'), 'work'))).toBe('deft-away');
    await one.deft.reachable();
    expect(await code(one.deps.auth.check(one.person('u_maya'), 'send'))).toBe('fine');
  });
});

describe('Deft can not be reached', () => {
  test('what is stored can be read for a day; changes, sync and sending wait', async () => {
    const maya = await one.signIn('u_maya'), person = one.person('u_maya');
    await one.deft.unreachable();
    one.clock.ahead += 23 * HOUR;
    expect((await maya.ask('me')).status).toBe(200);
    expect((await maya.ask('settings', { in: { theme: 'dark' } })).body.error).toMatchObject({ code: 'deft-away' });
    expect(await code(one.deps.auth.check(person, 'work'))).toBe('deft-away');
    expect(await code(one.deps.auth.check(person, 'send'))).toBe('deft-away');
    one.clock.ahead += 2 * HOUR;
    expect((await maya.ask('me')).body.error.code).toBe('deft-away');
    await one.deft.reachable();
    one.clock.ahead += MINUTE;
    expect((await maya.ask('me')).status).toBe(200);
  });
  test('asked too often: Deft did nothing, also when the words come from something before it', async () => {
    await one.signIn('u_maya');
    Object.assign(one.deft.behaviour, { status: 429, plainWords: true });
    await expect(one.deps.auth.call(one.person('u_maya'), 'task_create', { title: 'x' })).rejects.toMatchObject({ code: 'deft-away', sent: false });
  });
  test('a clock that is set back does not make it look away', async () => {
    await one.signIn('u_maya');
    await one.deft.unreachable();
    one.clock.ahead += 6 * MINUTE;
    expect(await code(one.deps.auth.check(one.person('u_maya'), 'work'))).toBe('deft-away');
    await one.deft.reachable();
    one.clock.ahead -= 2 * HOUR;
    expect(await code(one.deps.auth.check(one.person('u_maya'), 'work'))).toBe('fine');
  });
  test('a Deft that answers with an error is not a "no"', async () => {
    const maya = await one.signIn('u_maya');
    for (const status of [503, 429] as const) {
      one.deft.behaviour.status = status;
      one.clock.ahead += 6 * MINUTE;
      expect((await maya.ask('me')).status).toBe(200);
      expect(one.deps.auth.standing(one.person('u_maya'))).toBe('in');
    }
  });
});

describe('the tools of Deft', () => {
  test('only those on the list can be called, and none that approves anything', async () => {
    await one.signIn('u_maya');
    expect(Object.keys(TOOLS).filter((name) => /approv|message|delete|agent/.test(name))).toEqual([]);
    await expect(one.deps.auth.call(one.person('u_maya'), 'approval_approve' as never, {})).rejects.toThrow('not on the list');
    expect(one.deft.calls.some((call) => call.what.startsWith('approval'))).toBe(false);
  });
  test('saving files needs one more permission, asked for when it is first needed', async () => {
    const maya = await one.signIn('u_maya'), person = one.person('u_maya'), { auth } = one.deps;
    const make = () => auth.call(person, 'document_create', { title: 'From a mail', idempotency_key: 'd' });
    const prepare = () => auth.call(person, 'drive_upload_prepare', { mode: 'create', drive_id: 'dr_u_maya', name: 'a.pdf', mime_type: 'application/pdf', size_bytes: 3 });
    expect(await code(prepare())).toBe('needs-files');
    expect(auth.has(person, 'files')).toBe(false);
    await expect(one.signIn('u_jonas', maya, 'files')).rejects.toThrow('another-person');
    await one.signIn('u_maya', maya, 'files');
    expect(auth.has(person, 'files')).toBe(true);
    // A person's own drive is made with their first document.
    expect(await auth.call(person, 'drive_list', {})).toMatchObject({ drives: [] });
    await make();
    expect(await auth.call(person, 'drive_list', {})).toMatchObject({ drives: [{ id: 'dr_u_maya', kind: 'personal' }] });
    const ticket = await prepare() as { upload_id: string; upload_url: string; headers: Record<string, string> };
    await auth.upload(ticket, new Uint8Array([1, 2, 3]));
    expect(await auth.call(person, 'drive_upload_finalize', { upload_id: ticket.upload_id })).toMatchObject({ finalized: true, file: { name: 'a.pdf', size_bytes: 3 } });
    await expect(auth.upload({ ...ticket, upload_url: 'https://evil.example/api/mcp-drive-upload/1' }, new Uint8Array([1]))).rejects.toThrow('not one of this Deft');
    expect(await code(auth.call(person, 'calendar_event_create', {}))).toBe('needs-events');
    expect(await code(one.page().ask('signInStart', { in: { way: 'page', browser: maya.browser, alsoFor: 'events' } }).then(({ body }) => { throw body.error; }))).toBe('sign-in');
  });
  test('one more permission that comes back after the person signed out signs nobody in, and Deft gets the tokens back', async () => {
    const maya = await one.signIn('u_maya'), person = one.person('u_maya'), { auth } = one.deps;
    /** Asks for it, does something while the person is at Deft, and comes back. */
    const comesBack = async (kind: 'files' | 'events', meanwhile: () => unknown) => {
      const { url } = (await maya.ask('signInStart', { in: { way: 'page', browser: maya.browser, alsoFor: kind } })).body, back = await one.deft.agree(url, 'u_maya');
      await meanwhile();
      const { status, body } = await maya.ask('signInFinish', { session: null, in: { code: back.searchParams.get('code'), state: back.searchParams.get('state'), browser: maya.browser } });
      return { status, ...body };
    };
    const sessions = () => one.store.db.prepare('SELECT count(*) FROM sessions').pluck().get(), said = { status: 401, error: { code: 'sign-in', text: 'You are signed out, so this permission was not kept.', fix: 'Sign in with Deft, then ask for it again.' } }, before = one.deft.living('u_maya');
    expect(await comesBack('files', () => maya.ask('signOut'))).toEqual(said);
    expect([sessions(), auth.has(person, 'files')]).toEqual([0, false]);
    await until(() => one.deft.living('u_maya') === before, 'Deft did not get the tokens back');

    // A session that a permission gave belongs to the same sign-in: with one of them all are over. Two that are asked for at once both work.
    await one.signIn('u_maya', maya);
    const first = maya.session;
    const files = await comesBack('files', async () => { maya.session = (await comesBack('events', () => {})).session; });
    expect([files.status, auth.has(person, 'files'), auth.has(person, 'events'), sessions()]).toEqual([200, true, true, 3]);
    expect(await comesBack('events', async () => { maya.session = files.session; await maya.ask('signOut'); })).toEqual(said);
    expect([sessions(), (await maya.ask('me', { session: first })).status]).toEqual([0, 401]);
    // Another sign-in of the same person, in another browser, is no yes for this one.
    await one.signIn('u_maya', maya);
    await one.signIn('u_maya');
    expect(await comesBack('files', () => maya.ask('signOut'))).toEqual(said);
    expect(sessions()).toBe(1);
  });
  test('a grant for files that is dead is forgotten and asked for again. The person stays signed in', async () => {
    const maya = await one.signIn('u_maya'), person = one.person('u_maya'), { auth } = one.deps, make = () => code(auth.call(person, 'document_create', { title: 'x' }));
    await one.signIn('u_maya', maya, 'files');
    expect(await make()).toBe('fine');
    one.deft.endGrant('u_maya', 'write:workspace');
    expect([await make(), auth.has(person, 'files'), auth.standing(person), await make()]).toEqual(['needs-files', false, 'in', 'needs-files']);
    // A lost answer to its refresh is no reason to sign in again either.
    await one.signIn('u_maya', maya, 'files');
    one.clock.ahead += 2 * HOUR;
    expect(await code(auth.check(person, 'work'))).toBe('fine');
    one.deft.behaviour.loseRefreshAnswer = true;
    expect([await make(), auth.has(person, 'files'), auth.standing(person)]).toEqual(['needs-files', false, 'in']);
  });
  test('it is dead because they were taken out: then that is what is said', async () => {
    const maya = await one.signIn('u_maya'), person = one.person('u_maya');
    await one.signIn('u_maya', maya, 'files');
    await one.signIn('u_jonas');
    one.deft.remove('u_maya');
    expect(await code(one.deps.auth.call(person, 'document_create', { title: 'x' }))).toBe('refused');
  });
  test('a lost answer is told as such, and the same key does not do it twice', async () => {
    await one.signIn('u_maya');
    const make = () => one.deps.auth.call(one.person('u_maya'), 'task_create', { title: 'Send samples', idempotency_key: 'k1' });
    one.deft.behaviour.loseToolAnswer = true;
    await expect(make()).rejects.toMatchObject({ code: 'deft-away', sent: true });
    expect(await make()).toMatchObject({ title: 'Send samples', task_key: 'WEB-1' });
    expect(one.deft.tasks.length).toBe(1);
  });
  test('things made in Deft can be read again with the first grant alone, also an event', async () => {
    const maya = await one.signIn('u_maya'), person = one.person('u_maya'), { auth } = one.deps;
    await one.signIn('u_maya', maya, 'events');
    const task = await auth.call(person, 'task_create', { title: 'Send samples', description: 'Two <b> sheets\n\nof grey' }) as { id: string };
    const { event } = await auth.call(person, 'calendar_event_create', { title: 'Review', start: '2026-12-28T10:00:00Z', end: '2026-12-28T11:00:00Z' }) as { event: { id: string } };
    one.store.db.prepare("DELETE FROM grants WHERE kind = 'events'").run();
    expect(await auth.call(person, 'task_query', { project_id: 'pr_site' })).toMatchObject([{ id: task.id, title: 'Send samples' }]);
    expect(await auth.call(person, 'task_get', { task_id: task.id })).toMatchObject({ task: { description: 'Two <b> sheets\nof grey', created_by: 'u_maya' } });
    expect(await auth.call(person, 'search', { query: 'review' })).toMatchObject([{ id: `event:${event.id}` }]);
    expect(await auth.call(person, 'fetch', { id: `event:${event.id}` })).toMatchObject({ title: 'Review' });
    one.deft.trash(event.id);
    await expect(auth.call(person, 'fetch', { id: `event:${event.id}` })).rejects.toMatchObject({ said: 'fetch: event not found' });
  });
  test('Deft’s own refusal comes through with its words', async () => {
    await one.signIn('u_maya');
    await expect(one.deps.auth.call(one.person('u_maya'), 'task_create', { title: ' ' })).rejects.toMatchObject({ code: 'deft-said-no', said: 'task_create requires title' });
  });
});
