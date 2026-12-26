/** Signing in at Microsoft: what is asked for, what comes back, and what is said when something does not fit. */
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { startFakeMicrosoft, type FakeMicrosoft, type MicrosoftMailbox } from '../../test/fake-microsoft/index.ts';
import { rig, until, type Page, type Rig } from '../../test/help/server.ts';
import { CannotStart, readConfig } from '../config.ts';
import { hurry } from '../providers/graph/test/world.ts';
import { guess, type Outside } from '../providers/known.ts';
import { SignedOut } from '../providers/provider.ts';
import { PAUSE } from '../sync/keep.ts';

const EMAIL = 'maya@studio.example';
let one: Rig, microsoft: FakeMicrosoft, box: MicrosoftMailbox, maya: Page;
const begin = async (isPublic = false) => {
  PAUSE.ms = 20;
  for (const email of [EMAIL, 'jonas@studio.example', 'maya.private@outlook.example']) hurry(email);
  microsoft = await startFakeMicrosoft({ isPublic });
  box = microsoft.account(EMAIL, 'Maya Lindqvist');
  one = await rig({ config: { microsoft: microsoft.config } });
  maya = await one.signIn('u_maya');
};
const end = async () => { await one.stop(); await microsoft.stop(); };
beforeEach(() => begin()); afterEach(end);

const goTo = async (id?: string) => { const given = { kind: 'microsoft', browser: maya.browser }, { status, body } = id ? await maya.ask('reconnect', { params: { id }, in: given }) : await maya.ask('connect', { in: given }); expect(status, JSON.stringify(body)).toBe(200); return body.goTo as string; };
/** As the page does it: a no of theirs stands in the place of the code. */
const finish = async (back: URL, on = maya, browser = on.browser) => { const query = back.searchParams, no = query.get('error'); return on.ask('connectFinish', { in: { code: query.get('code') ?? new URLSearchParams({ error: no!, error_description: query.get('error_description') ?? '' }).toString(), state: query.get('state'), browser } }).then(({ status, body }) => ({ status, body: { ...body, ...body.error } })); };
const signIn = async (as = EMAIL, id?: string, how: Parameters<FakeMicrosoft['agree']>[2] = {}) => finish(await microsoft.agree(await goTo(id), as, how));
const mailboxes = () => one.store.db.prepare('SELECT count(*) FROM mailboxes').pluck().get();

describe('over to Microsoft and back', () => {
  test('asks for no more than is needed, with the address as a hint and a secret of our own', async () => {
    await maya.ask('guess', { in: { email: EMAIL } });
    const url = new URL(await goTo()), asked = Object.fromEntries(url.searchParams);
    expect(url.pathname).toBe('/common/oauth2/v2.0/authorize');
    expect(asked).toMatchObject({ response_type: 'code', response_mode: 'query', login_hint: EMAIL, code_challenge_method: 'S256', redirect_uri: 'http://localhost:8790/signed-in' });
    expect(asked.scope!.split(' ').sort()).toEqual(['https://graph.microsoft.com/Mail.ReadWrite', 'https://graph.microsoft.com/Mail.Send', 'https://graph.microsoft.com/User.Read', 'offline_access', 'openid', 'profile']);
    // A forced agreement stops everybody whose admin has agreed for them.
    expect(asked.prompt).toBeUndefined();
    expect(url.href).not.toContain(microsoft.config.secret);
  });
  test('connected: the address is the one that the mailbox itself says', async () => {
    const { status, body } = await signIn();
    expect(status, JSON.stringify(body)).toBe(200);
    expect(body.mailbox).toMatchObject({ kind: 'graph', email: EMAIL, name: EMAIL, sendAs: [{ email: EMAIL, name: 'Maya Lindqvist' }] });
    expect(one.store.mailbox(body.mailbox.id)).toMatchObject({ can: { labels: false, searchAll: true }, largest: 35 * 1024 * 1024 });
  });
  test('a personal account, and one app without a secret on one’s own computer', async () => {
    await end(); await begin(true);
    microsoft.account('maya.private@outlook.example', 'Maya', { personal: true });
    const { status, body } = await signIn('maya.private@outlook.example');
    expect(status, JSON.stringify(body)).toBe(200);
    expect(microsoft.heard.filter((it) => it.form).every((it) => !it.form!.has('client_secret'))).toBe(true);
    microsoft.old();
    box = microsoft.boxes.get('maya.private@outlook.example')!;
    box.deliver({ subject: 'Later' });
    await maya.ask('checkNow', { params: { id: body.mailbox.id } });
    await until(async () => (await maya.ask('threads', { in: { where: 'inbox' } })).body.threads.length === 1, 'the renewal without a secret did not work');
  });
  test('the answer counts once, for this browser and this person only', async () => {
    const back = await microsoft.agree(await goTo(), EMAIL), jonas = await one.signIn('u_jonas');
    expect((await finish(back, jonas, maya.browser)).status).toBe(400);
    const again = await microsoft.agree(await goTo(), EMAIL);
    expect((await finish(again, maya, 'another browser that somebody else has')).status).toBe(400);
    const third = await microsoft.agree(await goTo(), EMAIL);
    expect((await finish(third)).status).toBe(200);
    expect((await finish(third)).status).toBe(400);
    expect(mailboxes()).toBe(1);
  });
});

describe('a no, in words', () => {
  test('a permission is missing', async () => {
    const { status, body } = await signIn(EMAIL, undefined, { without: ['Mail.Send'] });
    expect([status, body.code]).toEqual([403, 'permission-missing']);
    expect(body.fix).not.toMatch(/box/);
  });
  test('the admin of the company has to agree first: with the address of the page where they do it', async () => {
    microsoft.behaviour.adminFirst = true;
    const { status, body } = await signIn();
    expect([status, body.code]).toEqual([403, 'admin-first']);
    expect(body.text).toBe('Your company wants its admin to agree before this app may read your mail.');
    expect(body.fix).toContain(`https://login.microsoftonline.com/organizations/adminconsent?client_id=${microsoft.config.id}`);
  });
  test('the person pressed Cancel, or had nobody to ask', async () => {
    const { status, body } = await signIn(EMAIL, undefined, { deny: true });
    expect([status, body.code]).toEqual([403, 'said-no']);
    expect(body.fix).toContain('adminconsent');
  });
  test('the account has no mailbox', async () => {
    box.hasMailbox = false;
    const { status, body } = await signIn();
    expect([status, body.code, body.text]).toEqual([400, 'signed-out', 'This Microsoft account has no mailbox that we can open.']);
  });
  test('the mailbox is here already', async () => {
    await signIn();
    const { status, body } = await signIn();
    expect([status, body.code]).toEqual([409, 'have-it']);
  });
  test('another account came back than the one of the mailbox, also when it goes by the same address', async () => {
    const { mailbox: { id } } = (await signIn()).body;
    microsoft.account('jonas@studio.example', 'Jonas');
    const { status, body } = await signIn('jonas@studio.example', id);
    expect([status, body.code]).toEqual([409, 'another-mailbox']);
    const other = microsoft.account(EMAIL, 'Somebody else');
    expect(other.oid).not.toBe(box.oid);
    expect((await signIn(EMAIL, id)).body.code).toBe('another-mailbox');
  });
  test('Microsoft gives nothing that lasts', async () => { microsoft.behaviour.noRefresh = true; expect((await signIn()).body.code).toBe('no-way-back'); });
  test('nothing is kept after any of them', async () => {
    microsoft.behaviour.adminFirst = true; await signIn(); microsoft.behaviour.adminFirst = false;
    await signIn(EMAIL, undefined, { without: ['Mail.ReadWrite'] }); await signIn(EMAIL, undefined, { deny: true });
    expect(mailboxes()).toBe(0);
  });
  test('this way is for a mailbox at Microsoft only', async () => {
    const { id } = one.connect('u_maya', 'old@studio.example');
    expect((await maya.ask('reconnect', { params: { id }, in: { kind: 'microsoft', browser: maya.browser } })).status).toBe(409);
    const { mailbox } = (await signIn()).body;
    for (const given of [{ kind: 'google', browser: maya.browser }, { kind: 'password', email: EMAIL, password: 'x' }]) expect((await maya.ask('reconnect', { params: { id: mailbox.id }, in: given })).status, given.kind).toBeGreaterThanOrEqual(400);
  });
});

describe('the sign-in that is kept', () => {
  const renewals = () => microsoft.heard.filter((it) => it.form?.get('grant_type') === 'refresh_token').length;
  test('one renewal for everybody who waits, and the new token is written down before it is used', async () => {
    const { mailbox: { id } } = (await signIn()).body, before = JSON.stringify(one.store.signIn(id));
    await until(() => one.store.mailbox(id)!.health.state === 'live');
    microsoft.old(); microsoft.behaviour.slowRenewMs = 50;
    const had = renewals(), provider = one.deps.providers.of(id), stop = AbortSignal.timeout(5000);
    await Promise.all([provider.check(stop), provider.search!('x', 5, stop), provider.labels!(stop)]);
    expect(renewals() - had).toBe(1);
    const now = JSON.stringify(one.store.signIn(id));
    expect(now).not.toBe(before);
    expect(now).toBe(JSON.stringify({ refresh: microsoft.grants[0]!.refresh }));
  });
  test.each([
    ['the password was changed', { status: 400, error: 'invalid_grant', codes: [50173] }, /Microsoft does not let us into/],
    ['it was not used for long', { status: 400, error: 'invalid_grant', codes: [700082] }, /Microsoft does not let us into/],
    ['the company wants a second proof', { status: 400, error: 'interaction_required', codes: [50076] }, /Your company wants you to sign in/],
    ['the agreement was taken back', { status: 400, error: 'invalid_grant', codes: [65001] }, /agree again/],
  ])('signed out: %s', async (_, no, words) => {
    const { mailbox: { id } } = (await signIn()).body;
    await until(() => one.store.mailbox(id)!.health.state === 'live');
    microsoft.old(); microsoft.behaviour.renew.push(no);
    await maya.ask('checkNow', { params: { id } });
    const health = await until(() => { const it = one.store.mailbox(id)!.health; return it.state === 'signed-out' && it; });
    expect(health.text).toMatch(words);
    expect((await signIn(EMAIL, id)).status).toBe(200);
    await until(() => one.store.mailbox(id)!.health.state === 'live', 'it did not go on');
  });
  test.each([
    ['the secret of the app has run out', { status: 401, error: 'invalid_client', codes: [7000222] }, 'The secret of this server’s app at Microsoft has run out.', /You are not signed out/],
    ['the service is busy', { status: 400, error: 'invalid_grant', codes: [90033] }, 'Microsoft does not answer right now.', /./],
    ['it is not there', { status: 503, error: 'temporarily_unavailable' }, 'Microsoft does not answer right now.', /./],
    ['the app is not taken', { status: 400, error: 'unauthorized_client', codes: [700016] }, 'Microsoft does not accept the app of this server.', /./],
  ])('not signed out: %s', async (_, no, text, fix) => {
    const { mailbox: { id } } = (await signIn()).body;
    await until(() => one.store.mailbox(id)!.health.state === 'live');
    for (let i = 0; i < 6; i++) microsoft.behaviour.renew.push(no);
    microsoft.old();
    await maya.ask('checkNow', { params: { id } });
    const health = await until(() => { const it = one.store.mailbox(id)!.health; return it.state === 'trouble' && it; });
    expect(health).toMatchObject({ text, fix: expect.stringMatching(fix) });
    await until(() => one.store.mailbox(id)!.health.state === 'live', 'it did not go on by itself');
  });
  test('nothing secret stands in a log, an error, an answer or an address of ours', async () => {
    const answers: string[] = [], ask = maya.ask.bind(maya);
    maya.ask = async (...it) => { const answer = await ask(...it); answers.push(JSON.stringify(answer.body)); return answer; };
    const { mailbox: { id } } = (await signIn()).body;
    await signIn(EMAIL, undefined, { without: ['Mail.Send'] });
    await until(() => one.store.mailbox(id)!.health.state === 'live');
    // Microsoft says our own token back in its words.
    microsoft.takeAway(EMAIL);
    await maya.ask('checkNow', { params: { id } });
    await until(() => one.store.mailbox(id)!.health.state === 'signed-out');
    const error = await (async () => one.deps.providers.of(id, true).check(AbortSignal.timeout(5000)))().catch((it: unknown) => it) as SignedOut;
    await maya.ask('me');
    // The page brings the code itself, and gets the state for that.
    const said = [...one.lines, ...answers, error.text, error.fix, String(error.stack), ...microsoft.heard.map((it) => it.path)].join('\n');
    for (const secret of microsoft.secrets) expect(said.includes(secret), secret.slice(0, 6)).toBe(false);
  });
});

test('without an app at Microsoft the person hears what is missing, who can add it, and where the guide is', async () => {
  const other = await rig();
  try {
    const page = await other.signIn('u_maya'), { body } = await page.ask('guess', { in: { email: 'maya@outlook.com' } });
    expect(body).toMatchObject({ way: 'microsoft', alsoPassword: false, steps: [{ text: expect.stringContaining('takes no passwords') }, { text: expect.stringMatching(/^You can add it/), url: expect.stringMatching(/microsoft\.md$/) }] });
    expect((await page.ask('connect', { in: { kind: 'microsoft', browser: page.browser } })).status).toBe(501);
  } finally { await other.stop(); }
  expect((await maya.ask('guess', { in: { email: 'maya@outlook.com' } })).body).toMatchObject({ way: 'microsoft', steps: [] });
});
test('a mailbox that came in over Microsoft signs in there again, also when nothing about its address says so', async () => {
  const { body } = await signIn();
  expect((await maya.ask('guess', { in: { email: EMAIL.toUpperCase() } })).body).toMatchObject({ provider: 'Microsoft', way: 'microsoft', alsoPassword: false, steps: [] });
  // Of the mailbox of somebody else nothing is said.
  expect((await (await one.signIn('u_jonas')).ask('guess', { in: { email: EMAIL } })).body.way).toBe('servers');
  expect(one.store.mailbox(body.mailbox.id)!.kind).toBe('graph');
  // Whoever may manage it signs it in as well.
  one.share(body.mailbox.id, 'u_jonas', 'manage');
  expect((await (await one.signIn('u_jonas')).ask('guess', { in: { email: EMAIL } })).body.way).toBe('microsoft');
});
test('a mailbox that came in with a password signs in with it again, also when its address says Microsoft by now', async () => {
  one.store.addMailbox({ person: one.person('u_maya'), kind: 'imap', name: 'Old', email: 'maya@outlook.com', signIn: {} });
  expect((await maya.ask('guess', { in: { email: 'Maya@outlook.com' } })).body).toEqual({ provider: 'outlook.com', way: 'servers', alsoPassword: false, steps: [], servers: null });
});
test('the name that Outlook looks for is left over from before: what the domain says about its own servers goes first', async () => {
  const at = (name: string, port: number) => [{ name, port, priority: 0, weight: 0 }], own: Record<string, ReturnType<typeof at>> = { '_imaps._tcp.studio.example': at('mail.studio.example', 993), '_submissions._tcp.studio.example': at('mail.studio.example', 465) };
  const out: Outside = { mx: async () => [{ exchange: 'mail.studio.example', priority: 10 }], srv: async (name) => own[name] ?? [], file: async () => null, cname: async () => ['autodiscover.outlook.com'] };
  expect(await guess(EMAIL, out)).toMatchObject({ way: 'password', servers: { imap: { host: 'mail.studio.example' } } });
});
test('a company whose mail goes through a filter first is known by the name that Outlook looks for', async () => {
  const out = (to: string): Outside => ({ mx: async () => [{ exchange: 'mx1.filter.example', priority: 10 }], srv: async () => [], file: async () => null, cname: async (name) => (name === 'autodiscover.studio.example' ? [to] : []) });
  expect(await guess(EMAIL, out('autodiscover.outlook.com'))).toMatchObject({ provider: 'Microsoft', way: 'microsoft' });
  expect(await guess(EMAIL, out('autodiscover.outlook.com.elsewhere.example'))).toMatchObject({ way: 'servers' });
});
test('the settings: a secret is needed for others only, and a made-up Microsoft for tests only', () => {
  const base = { DEFT_URL: 'https://team.example', DEFT_EMAIL_MICROSOFT_ID: 'a' }, secret = { DEFT_EMAIL_MICROSOFT_SECRET: 'b' }, far = { DEFT_EMAIL_URL: 'https://mail.example' }, at = { DEFT_EMAIL_MICROSOFT_AT: 'http://127.0.0.1:9' };
  expect(readConfig(base).microsoft).toEqual({ id: 'a', secret: null });
  expect(readConfig({ ...base, ...secret, ...far }).microsoft).toEqual({ id: 'a', secret: 'b' });
  expect(() => readConfig({ ...base, ...far })).toThrow(CannotStart);
  expect(() => readConfig({ DEFT_URL: 'https://team.example', ...secret })).toThrow(CannotStart);
  expect(readConfig({ ...base, ...at }).microsoft).toEqual({ id: 'a', secret: null, at: 'http://127.0.0.1:9' });
  for (const env of [{ DEFT_EMAIL_MICROSOFT_AT: 'https://microsoft.example' }, { ...at, ...secret, ...far }, { ...at, NODE_ENV: 'production' }]) expect(() => readConfig({ ...base, ...env })).toThrow('only for tests');
});
