/** The first way into a server that others can open: one address with a code, in its log. */
import { mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { rig, until, type Page, type Rig } from '../../test/help/server.ts';
import { folder } from '../../test/help/store.ts';
import { restore } from '../store/restore.ts';

const URL_ = 'https://email.studio.example', HOUR = 60 * 60_000, CLOSED = 'door-closed';
let one: Rig, place: ReturnType<typeof folder>;
const open = (config: Partial<Rig['config']> = {}) => rig({ path: place.path, config: { url: URL_, ...config } });
beforeEach(async () => { place = folder(); one = await open(); });
afterEach(async () => { await one.stop(); place.remove(); });

const said = () => one.lines.flatMap((line) => /(https?:\S+)\/#\/door\/([A-Za-z0-9_-]{43})$/.exec(line)?.slice(1, 3) ?? []);
/** The code that stands in the log last. */
const code = () => said().at(-1)!;
type Went = { page: Page; status: number; body: any };
const begin = (page: Page, door: string | null) => page.ask('signInStart', { in: { way: 'page', browser: page.browser }, ...(door === null ? {} : { headers: { 'X-Email-Door': door } }) });
const finish = async (page: Page, url: string, as: string): Promise<Went> => {
  const back = await one.deft.agree(url, as), { status, body } = await page.ask('signInFinish', { in: { code: back.searchParams.get('code'), state: back.searchParams.get('state'), browser: page.browser } });
  if (status === 200) page.session = body.session;
  return { page, status, body };
};
const enter = async (as: string, door: string | null): Promise<Went> => { const page = one.page(), begun = await begin(page, door); return begun.status === 200 ? finish(page, begun.body.url, as) : { page, status: begun.status, body: begun.body }; };
const refusal = async (as: string, door: string | null) => { const { status, body } = await enter(as, door); return status === 200 ? 'in' : body.error.code as string; };
const nothingKept = async (as: string) => {
  for (const table of ['people', 'sessions', 'grants']) expect(one.store.db.prepare(`SELECT count(*) FROM ${table}`).pluck().get(), table).toBe(0);
  expect([one.store.meta('workspace'), one.store.meta('opened')]).toEqual([null, null]);
  await until(() => one.deft.living(as) === 0, 'the tokens were not given back');
};

describe('the address in the log', () => {
  test('lets an owner in, and from then on everybody of the workspace. It is written once, and never again', async () => {
    expect(said()).toEqual([URL_, code()]);
    const { page, status } = await enter('u_hanne', code());
    expect([status, (await page.ask('me')).body.role]).toEqual([200, 'owner']);
    expect(await refusal('u_maya', null)).toBe('in');
    expect(await refusal('u_gil', null)).toBe('in');
    expect(await refusal('u_priya', null)).toBe('another-workspace');
    const before = one.lines.length;
    await one.restart();
    expect(one.lines.slice(before).filter((line) => /door|DEFT_EMAIL_WORKSPACE/.test(line))).toEqual([]);
    expect([(await one.page(page.session).ask('me')).status, await refusal('u_jonas', null)]).toEqual([200, 'in']);
  });
  test('an admin is enough', async () => {
    one.deft.people.find((person) => person.id === 'u_jonas')!.role = 'admin';
    expect([await refusal('u_jonas', code()), await refusal('u_maya', null)]).toEqual(['in', 'in']);
  });
  test('a member and a guest are not, nothing of them is kept, and the address is as good as before', async () => {
    for (const person of ['u_maya', 'u_gil']) {
      expect(await refusal(person, code())).toBe('not-an-admin');
      await nothingKept(person);
    }
    expect(await refusal('u_hanne', code())).toBe('in');
  });
  test('without it nobody gets in, not even the owner', async () => {
    for (const person of ['u_hanne', 'u_maya', 'u_priya']) { expect(await refusal(person, null)).toBe('workspace-not-set'); await nothingKept(person); }
    const { body } = await enter('u_hanne', null);
    expect(body.error.fix).toBe('Whoever runs this server opens the address that stands in its log, or sets DEFT_EMAIL_WORKSPACE to w_studio.');
  });
  test('it belongs to whoever has it: the owner of another workspace takes the server for theirs', async () => {
    expect([await refusal('u_priya', code()), await refusal('u_hanne', null)]).toEqual(['in', 'another-workspace']);
  });
});

describe('a code that does not count', () => {
  const words = async (door: string) => { const page = one.page(), { status, body } = await begin(page, door); return JSON.stringify([status, body]); };
  test('a wrong one, one from before, one that ran out and none at all sound the same', async () => {
    const wrong = await words('A'.repeat(43)), first = code();
    expect(JSON.parse(wrong)).toEqual([403, { error: { code: CLOSED, text: 'This address has run out, or it was used already.', fix: 'Whoever runs this server starts it again. Then a new address stands in its log.' } }]);
    await one.restart();
    expect(code()).not.toBe(first);
    one.clock.ahead += HOUR - 60_000;
    expect(JSON.parse(await words(code()))[0]).toBe(200);
    for (const door of [first, 'x', 'é', 'A'.repeat(100_000).slice(0, 4000), `${code()}A`, code().toLowerCase()]) expect(await words(encodeURIComponent(door)), door.slice(0, 50)).toBe(wrong);
    one.clock.ahead += 61_000;
    expect(await words(code())).toBe(wrong);
    // A clock that is set back does not make it count for longer.
    one.clock.ahead -= 2 * HOUR;
    expect(await words(code())).toBe(wrong);
    expect(one.deft.calls.filter((call) => call.what === 'token')).toEqual([]);
  });
  test('it runs out also while the person is in Deft', async () => {
    const page = one.page();
    one.clock.ahead += HOUR - 60_000;
    const begun = await begin(page, code());
    one.clock.ahead += 2 * 60_000;
    const { body } = await finish(page, begun.body.url, 'u_hanne');
    expect(body.error.code).toBe(CLOSED);
    await nothingKept('u_hanne');
  });
  test('a start in the middle ends it, and the new one works', async () => {
    const page = one.page(), begun = await begin(page, code());
    await one.restart();
    const after = one.page();
    Object.assign(after, { browser: page.browser });
    expect((await finish(after, begun.body.url, 'u_hanne')).body.error.code).toBe(CLOSED);
    await nothingKept('u_hanne');
    expect(await refusal('u_hanne', code())).toBe('in');
  });
  test('when the server has its workspace no code says anything any more', async () => {
    const door = code();
    await enter('u_hanne', door);
    for (const any of [door, 'A'.repeat(43)]) expect([await refusal('u_maya', any), await refusal('u_priya', any)]).toEqual(['in', 'another-workspace']);
  });
});

describe('twice at the same moment', () => {
  const both = async (...people: string[]) => {
    const all = await Promise.all(people.map(async (person) => { const page = one.page(); return { person, page, url: (await begin(page, code())).body.url as string }; }));
    let waiting = 0, go = () => {};
    const met = new Promise<void>((done) => { go = done; });
    one.deft.behaviour.meanwhile = (what) => { if (what !== 'platform_context') return; if (++waiting === people.length) go(); return met; };
    const went = await Promise.all(all.map(({ page, url, person }) => finish(page, url, person)));
    one.deft.behaviour.meanwhile = null;
    return went.map(({ status, body }) => (status === 200 ? 'in' : body.error.code as string));
  };
  test('two owners: one workspace has the server, and nothing of the other one is kept', async () => {
    const went = await both('u_hanne', 'u_priya');
    expect([...went].sort()).toEqual(['another-workspace', 'in']);
    expect(one.store.db.prepare('SELECT count(DISTINCT workspace) FROM people').pluck().get()).toBe(1);
    const out = went[0] === 'in' ? 'u_priya' : 'u_hanne';
    await until(() => one.deft.living(out) === 0, 'the tokens were not given back');
    expect(one.lines.filter((line) => line.includes('now belongs'))).toHaveLength(1);
  });
  test('an owner and a member of the same workspace: both are in only because the owner is', async () => {
    const went = await both('u_maya', 'u_hanne');
    expect(went[1]).toBe('in');
    expect(['in', 'not-an-admin']).toContain(went[0]);
    expect(one.store.meta('workspace')).toBe('w_studio');
  });
});

describe('what is kept', () => {
  test('a backup from before does not know the workspace, one from after does, and a used code opens neither', async () => {
    await one.stop();
    const backups = join(place.path, 'backups');
    mkdirSync(backups);
    one = await open({ backups });
    await one.deps.backup.run();
    const [before] = readdirSync(backups).filter((name) => name.endsWith('.backup')), door = code();
    one.clock.ahead += 1000;
    await enter('u_hanne', door);
    await one.deps.backup.run();
    const after = readdirSync(backups).filter((name) => name.endsWith('.backup')).sort().at(-1);
    await one.restart(() => restore(one.config, join(backups, after!), () => {}));
    expect([await refusal('u_maya', null), await refusal('u_priya', door)]).toEqual(['in', 'another-workspace']);
    const lines = one.lines.length;
    await one.restart(() => restore(one.config, join(backups, before!), () => {}));
    expect(one.lines.slice(lines).filter((line) => line.includes('/#/door/'))).toHaveLength(1);
    expect([await refusal('u_maya', null), await refusal('u_hanne', door), await refusal('u_hanne', code())]).toEqual(['workspace-not-set', CLOSED, 'in']);
  });
  test('a workspace that only the setting named opens nothing without it. The address is for its owners alone then', async () => {
    one.config.workspace = 'w_studio';
    const before = said().length;
    await one.restart();
    expect(said()).toHaveLength(before);
    const { page } = await enter('u_maya', null);
    one.config.workspace = null;
    await one.restart();
    expect([(await one.page(page.session).ask('me')).body.error.code, await refusal('u_maya', null)]).toEqual(['sign-in', 'workspace-not-set']);
    expect([await refusal('u_priya', code()), await refusal('u_maya', code()), await refusal('u_hanne', code())]).toEqual(['another-workspace', 'not-an-admin', 'in']);
    expect((await one.page(page.session).ask('me')).status).toBe(200);
  });
  test('the setting counts more than the code: another one stops the start, and none is written when it is set', async () => {
    await enter('u_hanne', code());
    one.config.workspace = 'w_harbour';
    await expect(one.restart()).rejects.toThrow(/belongs to the workspace w_studio.*DEFT_EMAIL_WORKSPACE/);
    one.config.workspace = 'w_studio';
    const lines = said().length;
    await one.restart();
    expect(said()).toHaveLength(lines);
  });
  test('the code stands in the log alone: not in the files, nor in an answer, nor in an address of Deft', async () => {
    const page = one.page(), begun = await begin(page, code()), done = await finish(page, begun.body.url, 'u_hanne'), answers = [begun.body, done.body, (await page.ask('me')).body, (await page.ask('server')).body];
    expect(JSON.stringify(answers)).not.toContain(code());
    const all = one.store.db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").pluck().all() as string[];
    for (const table of all) expect(JSON.stringify(one.store.db.prepare(`SELECT * FROM "${table}"`).all()), table).not.toContain(code());
  });
});

test('a server on this machine alone has no such address, and the first who signs in gives it its workspace', async () => {
  await one.stop();
  one = await open({ url: 'http://127.0.0.1:8790' });
  expect(said()).toEqual([]);
  expect([await refusal('u_maya', null), await refusal('u_priya', null)]).toEqual(['in', 'another-workspace']);
});
