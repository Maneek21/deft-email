import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { rig, until, type Rig } from '../../test/help/server.ts';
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
    const maya = await one.signIn('u_maya'), stream = await maya.listen((await maya.ask('me')).body.event);
    one.deft.remove('u_maya');
    one.clock.ahead += 5 * MINUTE + 1;
    // Anything that wakes the stream, here an event for somebody else.
    one.deps.events.say({ is: 'draft-gone', id: 'd' }, { person: one.person('u_jonas') });
    expect(await stream.next()).toMatchObject({ event: { is: 'signed-out', why: 'refused' } });
  });

  test('disconnected in Deft is not removed: it means "sign in again", and then all goes on', async () => {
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
  test('a lost answer is told as such, and the same key does not do it twice', async () => {
    await one.signIn('u_maya');
    const make = () => one.deps.auth.call(one.person('u_maya'), 'task_create', { title: 'Send samples', idempotency_key: 'k1' });
    one.deft.behaviour.loseToolAnswer = true;
    await expect(make()).rejects.toMatchObject({ code: 'deft-away', sent: true });
    expect(await make()).toMatchObject({ title: 'Send samples', task_key: 'WEB-1' });
    expect(one.deft.tasks.length).toBe(1);
  });
  test('Deft’s own refusal comes through with its words', async () => {
    await one.signIn('u_maya');
    await expect(one.deps.auth.call(one.person('u_maya'), 'task_create', { title: ' ' })).rejects.toMatchObject({ code: 'deft-said-no', said: 'task_create requires title' });
  });
});
