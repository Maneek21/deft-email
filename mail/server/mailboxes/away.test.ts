/** Signing in with Google through the whole server, against a made-up Google. */
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { startFakeGoogle, CLIENT, EMAIL as MAIL, MODIFY, type FakeGoogle, type GoogleMailbox } from '../../test/fake-google/index.ts';
import { rig, until, type Answered, type Page, type Rig } from '../../test/help/server.ts';
import { readConfig } from '../config.ts';
import { PAUSE } from '../sync/keep.ts';
import { nextWay } from './way.ts';

const EMAIL = 'maya@studio.example';
let one: Rig, google: FakeGoogle, maya: Page, box: GoogleMailbox, answers: string[];
beforeEach(async () => {
  PAUSE.ms = 20;
  google = await startFakeGoogle();
  box = google.account(EMAIL, 'Maya Lindqvist', ['Suppliers']);
  one = await rig({ config: { google: google.config } });
  maya = await one.signIn('u_maya');
  answers = [];
});
afterEach(async () => {
  // Nothing secret comes out anywhere: not to the page, not into the log, not into the address of a request to Google.
  const out = [...answers, ...one.lines, ...google.heard.map((it) => it.path), JSON.stringify(one.store.db.prepare('SELECT event FROM events').all())].join('\n');
  for (const secret of google.secrets) expect(out).not.toContain(secret);
  await one.stop();
  await google.stop();
});
const ask = async (page: Page, ...it: Parameters<Page['ask']>): Promise<Answered> => { const answer = await page.ask(...it); answers.push(JSON.stringify(answer.body), JSON.stringify([...answer.headers])); return answer; };
const begin = async (page = maya, id?: string) => (id ? await ask(page, 'reconnect', { params: { id }, in: { kind: 'google', browser: page.browser } }) : await ask(page, 'connect', { in: { kind: 'google', browser: page.browser } }));
const finish = (back: URL, page = maya, browser = page.browser) => ask(page, 'connectFinish', { in: { code: back.searchParams.get('code') ?? '', state: back.searchParams.get('state'), browser } });
const connect = async (page = maya, as = EMAIL) => finish(await google.agree((await begin(page)).body.goTo, as), page);
const mailboxes = async (page = maya) => (await ask(page, 'me')).body.mailboxes;

test('the page of Google is asked for no more than is needed, with PKCE and one state', async () => {
  await ask(maya, 'guess', { in: { email: 'maya@gmail.com' } });
  const { status, body } = await begin(), url = new URL(body.goTo), said = Object.fromEntries(url.searchParams);
  expect(status).toBe(200);
  expect(url.origin + url.pathname).toBe(`${google.url}/o/oauth2/v2/auth`);
  expect(said).toEqual({ client_id: CLIENT.id, redirect_uri: 'http://localhost:8790/signed-in', response_type: 'code', scope: `openid email ${MODIFY}`, state: expect.stringMatching(/^.{40,}$/), code_challenge: expect.stringMatching(/^[\w-]{43}$/), code_challenge_method: 'S256', access_type: 'offline', prompt: 'consent', login_hint: 'maya@gmail.com' });
  expect(body.goTo).not.toContain(CLIENT.secret);
  expect(new URL((await begin()).body.goTo).searchParams.get('state')).not.toBe(said.state);
});

test('the mailbox comes in with its mail, its addresses and its labels, and only the refresh token is kept, sealed', async () => {
  for (let i = 0; i < 5; i++) box.deliver({ subject: `Letter ${i}`, at: Date.now() - i * 60_000 });
  box.sendAs.push({ sendAsEmail: 'hello@studio.example', displayName: '', verificationStatus: 'accepted' }, { sendAsEmail: 'not-yet@studio.example', displayName: '', verificationStatus: 'pending' });
  const { status, body } = await connect();
  expect(status, JSON.stringify(body)).toBe(200);
  expect(body.mailbox).toMatchObject({ kind: 'gmail', name: EMAIL, email: EMAIL, mine: true, can: { labels: true, searchAll: true }, sendAs: [{ email: EMAIL, name: 'Maya Lindqvist', from: 'provider' }, { email: 'hello@studio.example', name: 'Maya Lindqvist', from: 'provider' }] });
  await until(async () => (await ask(maya, 'threads', { in: { where: 'inbox' } })).body.total === 5, 'the mail did not come in');
  expect((await ask(maya, 'me')).body.labels.map((label: { name: string }) => label.name)).toEqual(['Suppliers']);
  expect(one.store.signIn(body.mailbox.id)).toEqual({ refresh: google.grants[0]!.refresh });
  // In the file it is sealed.
  expect((one.store.db.prepare('SELECT sign_in FROM mailboxes').pluck().get() as Buffer).toString('latin1')).not.toContain(google.grants[0]!.refresh);
  expect((await ask(maya, 'addSendAs', { params: { id: body.mailbox.id }, in: { address: { name: '', email: 'x@studio.example' } } })).body.error.code).toBe('provider-decides');
});

describe('the answer of Google counts', () => {
  const back = async () => google.agree((await begin()).body.goTo, EMAIL);
  const over = { status: 400, body: { error: { code: 'sign-in-over', text: expect.stringMatching(/\w/), fix: expect.stringMatching(/\w/) } } };
  test('only in the browser that began it, and is used up by the first try', async () => {
    const url = await back();
    expect(await finish(url, maya, 'x'.repeat(32))).toMatchObject(over);
    expect(await finish(url)).toMatchObject(over);
    expect(google.heard.filter((it) => it.path === '/token')).toEqual([]);
  });
  test('only for the person who began it', async () => {
    const url = await back(), jonas = await one.signIn('u_jonas');
    expect(await finish(url, jonas, maya.browser)).toMatchObject(over);
    expect(await finish(url)).toMatchObject(over);
    expect([await mailboxes(), await mailboxes(jonas)]).toEqual([[], []]);
  });
  test('once, also when both come at the same moment', async () => {
    const url = await back(), both = await Promise.all([finish(url), finish(url)]);
    expect(both.map((it) => it.status).sort()).toEqual([200, 400]);
    expect(await mailboxes()).toHaveLength(1);
  });
  test('for ten minutes, and never for a state that is not ours', async () => {
    const url = await back();
    url.searchParams.set('state', 'made-up');
    expect(await finish(url)).toMatchObject(over);
    const old = await back();
    one.clock.ahead += 11 * 60_000;
    expect(await finish(old)).toMatchObject(over);
  });
  test('and a state of the sign-in at Deft is none of ours', async () => {
    const begun = await maya.ask('signInStart', { in: { way: 'page', browser: maya.browser } }), state = new URL(begun.body.url).searchParams.get('state');
    expect(await ask(maya, 'connectFinish', { in: { code: 'x', state, browser: maya.browser } })).toMatchObject(over);
  });
  test('not when the session ends meanwhile, and Google gets the permission back', async () => {
    const url = await back();
    google.behaviour.slowMs = 150;
    const going = finish(url);
    await until(() => google.heard.some((it) => it.path.endsWith('/profile')), 'it did not get that far');
    await maya.ask('signOut');
    expect((await going).status).toBe(401);
    await until(() => !google.letsIn(EMAIL), 'the permission was not given back');
    expect(one.store.db.prepare('SELECT count(*) FROM mailboxes').pluck().get()).toBe(0);
  });
});

describe('it says no in words, keeps nothing, and gives the permission back', () => {
  test('when the person took a permission away on the page of Google', async () => {
    const { status, body } = await finish(await google.agree((await begin()).body.goTo, EMAIL, { without: [MODIFY] }));
    expect([status, body.error]).toEqual([403, { code: 'permission-missing', text: 'Google did not give us all we need for your mail.', fix: 'Sign in again and leave every box on the page of Google ticked.' }]);
    await until(() => !google.letsIn(EMAIL), 'the permission was not given back');
    expect(await mailboxes()).toEqual([]);
  });
  test('when nothing came that lasts', async () => {
    google.behaviour.noRefresh = true;
    expect((await connect()).body.error).toMatchObject({ code: 'no-way-back', fix: expect.stringContaining('Google account') });
    expect(await mailboxes()).toEqual([]);
  });
  test('when the code is worth nothing, or Google does not know this server, or does not answer', async () => {
    const url = await google.agree((await begin()).body.goTo, EMAIL);
    url.searchParams.set('code', '4/made-up');
    expect((await finish(url)).body.error).toMatchObject({ code: 'signed-out' });
    const again = await google.agree((await begin()).body.goTo, EMAIL);
    one.config.google!.secret = 'another';
    expect((await finish(again)).body.error).toMatchObject({ code: 'google-app', fix: expect.stringContaining('person who runs this server') });
  });
  test('when the company does not let this app in, or the account has no mail', async () => {
    google.behaviour.companySaysNo = true;
    expect((await connect()).body.error).toMatchObject({ code: 'signed-out', text: expect.stringContaining('company') });
    google.behaviour.companySaysNo = false;
    google.behaviour.say.push({ status: 400, reason: 'failedPrecondition', message: 'Mail service not enabled' });
    expect((await connect()).body.error).toMatchObject({ text: 'This Google account has no Gmail mailbox.' });
    expect(await mailboxes()).toEqual([]);
  });
});

test('a mailbox that is here already stays as it is, and keeps its permission', async () => {
  await connect();
  expect((await connect()).body.error).toMatchObject({ code: 'have-it' });
  await new Promise((done) => setTimeout(done, 100));
  expect(google.letsIn(EMAIL)).toBe(true);
  expect(await mailboxes()).toHaveLength(1);
});

test('signed out at Google and in again: it says so, nothing is lost, and another account is refused', async () => {
  for (let i = 0; i < 3; i++) box.deliver({ subject: `Letter ${i}` });
  const { id } = (await connect()).body.mailbox, rows = async () => (await ask(maya, 'threads', { in: { where: 'inbox' } })).body.threads.map((row: { id: string }) => row.id).sort();
  await until(async () => (await rows()).length === 3, 'the mail did not come in');
  const before = await rows();
  google.takeAway(EMAIL);
  await ask(maya, 'checkNow', { params: { id } });
  await until(async () => (await mailboxes())[0].health.state === 'signed-out', 'it did not notice');
  expect((await mailboxes())[0].health).toMatchObject({ text: 'Google does not let us into this mailbox any more.', fix: expect.stringContaining('Sign in with Google again') });
  google.account('somebody@else.example');
  const goTo = (await begin(maya, id)).body.goTo;
  expect(new URL(goTo).searchParams.get('login_hint')).toBe(EMAIL);
  expect((await finish(await google.agree(goTo, 'somebody@else.example'))).body.error).toEqual({ code: 'another-mailbox', text: `This is the mailbox of ${EMAIL}, not of somebody@else.example.`, fix: `Sign in as ${EMAIL}, or connect the other one as a new mailbox.` });
  await until(() => !google.letsIn('somebody@else.example'), 'the permission of the other account was not given back');
  box.deliver({ subject: 'Meanwhile' });
  const { status, body } = await finish(await google.agree((await begin(maya, id)).body.goTo, EMAIL));
  expect([status, body.mailbox.id, body.mailbox.health.state]).toEqual([200, id, 'live']);
  await until(async () => (await rows()).length === 4, 'what came meanwhile is missing');
  expect(await rows()).toEqual(expect.arrayContaining(before));
});

describe('who signed in, and into what', () => {
  test('is asked again when they come back: somebody who lost the right meanwhile gets a no, and nothing of the mailbox is used', async () => {
    const { id } = (await connect()).body.mailbox, jonas = await one.signIn('u_jonas');
    one.share(id, 'u_jonas', 'manage');
    const back = await google.agree((await begin(jonas, id)).body.goTo, EMAIL), before = one.store.signIn(id);
    one.store.db.prepare('DELETE FROM access').run();
    const heard = google.heard.length;
    expect((await finish(back, jonas)).status).toBe(404);
    expect(google.heard.slice(heard).filter((it) => it.path.endsWith('/profile'))).toEqual([]);
    expect(one.store.signIn(id)).toEqual(before);
    // Maya still uses the permission.
    expect(google.letsIn(EMAIL)).toBe(true);
    // Lost while the new sign-in is tried: the step that would write it down says no, and the sync goes on with the old one.
    one.share(id, 'u_jonas', 'manage');
    google.behaviour.meanwhile = (name) => { if (name === 'sendAs.list') one.store.db.prepare('DELETE FROM access').run(); };
    expect((await finish(await google.agree((await begin(jonas, id)).body.goTo, EMAIL), jonas)).status).toBe(404);
    google.behaviour.meanwhile = null;
    expect(one.store.signIn(id)).toEqual(before);
    box.deliver({ subject: 'Goes on' });
    await ask(maya, 'checkNow', { params: { id } });
    await until(async () => (await ask(maya, 'threads', { in: { where: 'inbox' } })).body.total === 1, 'the sync does not go on');
  });
  test('a change of the way in that was begun before another one is over with it', async () => {
    const { id } = (await connect()).body.mailbox, back = await google.agree((await begin(maya, id)).body.goTo, EMAIL);
    nextWay(one.store, id);
    expect((await finish(back)).body.error).toMatchObject({ code: 'changed-meanwhile', text: expect.stringMatching(/\w/), fix: expect.stringMatching(/\w/) });
  });
  test('is known by the number of the account, whatever its address is by now', async () => {
    const { id } = (await connect()).body.mailbox, number = box.sub;
    expect(one.store.db.prepare('SELECT account FROM ways WHERE mailbox = ?').pluck().get(id)).toBe(number);
    // The address belongs to somebody else by now.
    box.sub = 'another';
    expect((await finish(await google.agree((await begin(maya, id)).body.goTo, EMAIL))).body.error).toMatchObject({ code: 'another-mailbox', text: `This is another account than the one this mailbox was connected with, though both are called ${EMAIL}.` });
    // The same account, with a new address.
    box.sub = number;
    const now = google.account('maya.lindqvist@studio.example', 'Maya Lindqvist');
    now.sub = number;
    const { status, body } = await finish(await google.agree((await begin(maya, id)).body.goTo, now.email));
    expect([status, body.mailbox.id, body.mailbox.email, body.mailbox.name]).toEqual([200, id, now.email, now.email]);
    // And it is here already, for whoever wants to connect it once more.
    expect((await connect(maya, now.email)).body.error).toMatchObject({ code: 'have-it' });
  });
});

test('when Google does not say its number of the account, and it was known, the address alone is not enough', async () => {
  const { id } = (await connect()).body.mailbox, before = one.store.signIn(id), number = box.sub;
  box.sub = '';
  const no = await finish(await google.agree((await begin(maya, id)).body.goTo, EMAIL));
  expect([no.status, no.body.error]).toEqual([409, { code: 'another-mailbox', text: 'Google did not say which account this is, so it can not be taken for the one of this mailbox.', fix: 'Sign in with Google once more.' }]);
  expect(one.store.signIn(id)).toEqual(before);
  // A mailbox whose number nobody knows goes by its address, as before.
  one.store.db.prepare('UPDATE ways SET account = NULL').run();
  expect((await finish(await google.agree((await begin(maya, id)).body.goTo, EMAIL))).status).toBe(200);
  box.sub = number;
});

describe('a permission that nobody needs', () => {
  const without = async (taken: string[], as = EMAIL) => finish(await google.agree((await begin()).body.goTo, as, { without: taken }));
  test('is given back also when no address came with it', async () => {
    expect((await without([MODIFY, MAIL])).body.error.code).toBe('permission-missing');
    await until(() => !google.letsIn(EMAIL), 'the permission was not given back');
  });
  test('and not when a mailbox here may use it', async () => {
    await connect();
    expect((await without([MODIFY, MAIL])).body.error.code).toBe('permission-missing');
    await new Promise((done) => setTimeout(done, 100));
    expect(google.letsIn(EMAIL)).toBe(true);
    // Another account is somebody else, by its number.
    google.account('other@studio.example');
    await without([MODIFY, MAIL], 'other@studio.example');
    await until(() => !google.letsIn('other@studio.example'), 'the permission was not given back');
    // When a mailbox here does not know its number, it may be that one.
    one.store.db.prepare('UPDATE ways SET account = NULL').run();
    google.account('third@studio.example');
    await without([MODIFY, MAIL], 'third@studio.example');
    await new Promise((done) => setTimeout(done, 100));
    expect(google.letsIn('third@studio.example')).toBe(true);
  });
  test('is given back by the address that the mailbox itself has said, when the sign-in is refused after that', async () => {
    const { id } = (await connect()).body.mailbox;
    // Of the mailbox here nobody knows the number, so only the address can say that it is another one. Google does not name it with the sign-in.
    one.store.db.prepare('UPDATE ways SET account = NULL').run();
    google.account('other@studio.example');
    const back = await google.agree((await begin(maya, id)).body.goTo, 'other@studio.example', { without: [MAIL] });
    expect((await finish(back)).body.error).toMatchObject({ code: 'another-mailbox', text: `This is the mailbox of ${EMAIL}, not of other@studio.example.` });
    await until(() => !google.letsIn('other@studio.example'), 'the permission was not given back');
    expect(google.letsIn(EMAIL)).toBe(true);
  });
  test('and what Google does not take back stands in the log, without anything secret', async () => {
    const { id } = (await connect()).body.mailbox;
    google.takeAway(EMAIL);
    await ask(maya, 'removeMailbox', { params: { id } });
    await until(() => one.lines.some((line) => line === 'mailboxes: Google did not take a permission back: it says 400 invalid_token'), 'it is not in the log');
  });
  test('ends before a new sign-in is begun, so that it does not end that one too', async () => {
    const { id } = (await connect()).body.mailbox;
    google.behaviour.slowRevokeMs = 300;
    expect((await ask(maya, 'removeMailbox', { params: { id } })).status).toBe(200);
    const { status, body } = await connect();
    expect(status, JSON.stringify(body)).toBe(200);
    await new Promise((done) => setTimeout(done, 400));
    expect(google.letsIn(EMAIL)).toBe(true);
    await until(() => one.store.mailbox(body.mailbox.id)!.health.state === 'live', 'the new one does not work');
  });
});

test('a new refresh token that comes while the server stops is not lost', async () => {
  const { id } = (await connect()).body.mailbox;
  await until(() => one.store.mailbox(id)!.health.state === 'live', 'it did not fill');
  google.behaviour.turnsTokens = true;
  google.behaviour.slowRenewMs = 700;
  google.old();
  const before = google.heard.filter((it) => it.path === '/token').length;
  await ask(maya, 'checkNow', { params: { id } });
  await until(() => google.heard.filter((it) => it.path === '/token').length > before, 'it did not renew');
  // From now on the old one is worth nothing.
  await one.restart(async () => { await until(() => google.grants[0]!.before, 'Google gave no new one'); google.grants[0]!.before = undefined; google.behaviour.turnsTokens = false; google.behaviour.slowRenewMs = 0; });
  expect(one.store.signIn(id)).toMatchObject({ refresh: google.grants[0]!.refresh });
  box.deliver({ subject: 'After the stop' });
  maya = await one.signIn('u_maya');
  await until(async () => (await ask(maya, 'threads', { in: { where: 'inbox' } })).body.total === 1, 'the mailbox does not open any more');
});

test('removing a mailbox gives the permission back, once, and never waits for it', async () => {
  const { id } = (await connect()).body.mailbox;
  expect((await ask(maya, 'removeMailbox', { params: { id } })).body).toEqual({ ok: true });
  await until(() => !google.letsIn(EMAIL), 'the permission was not given back');
  expect(google.heard.filter((it) => it.path === '/revoke')).toHaveLength(1);
  // Somebody else has the same mailbox: it must go on for them.
  const jonas = await one.signIn('u_jonas'), mine = (await connect()).body.mailbox.id, theirs = (await connect(jonas)).body.mailbox.id;
  await ask(maya, 'removeMailbox', { params: { id: mine } });
  await new Promise((done) => setTimeout(done, 100));
  expect(google.letsIn(EMAIL)).toBe(true);
  // Google can not be reached: the mailbox goes all the same.
  await google.stop();
  expect((await ask(jonas, 'removeMailbox', { params: { id: theirs } })).body).toEqual({ ok: true });
  await until(() => one.lines.includes('mailboxes: Google did not take a permission back: Google does not answer.'), 'it is not in the log');
});

test('Google is offered only when this server has an app there', async () => {
  one.store.addMailbox({ person: one.person('u_maya'), kind: 'gmail', name: 'Studio', email: 'maya@behind-a-filter.example', signIn: {} });
  expect((await ask(maya, 'guess', { in: { email: 'maya@behind-a-filter.example' } })).body, 'one that is here signs in where it came from').toMatchObject({ way: 'google', alsoPassword: false });
  const known = async () => (await ask(maya, 'guess', { in: { email: 'somebody@gmail.com' } })).body;
  expect(await known()).toMatchObject({ way: 'google', alsoPassword: true, steps: expect.any(Array) });
  one.store.addMailbox({ person: one.person('u_maya'), kind: 'gmail', name: 'Studio', email: 'somebody@gmail.com', signIn: {} });
  expect((await known()).alsoPassword, 'one that is here can go over to an app password').toBe(true);
  const other = await rig(), page = await other.signIn('u_maya');
  try {
    expect((await page.ask('guess', { in: { email: 'somebody@gmail.com' } })).body).toMatchObject({ way: 'password', alsoPassword: false });
    expect(await page.ask('connect', { in: { kind: 'google', browser: page.browser } })).toMatchObject({ status: 501, body: { error: { code: 'not-built' } } });
  } finally { await other.stop(); }
});

test('the address of a made-up Google is taken only on this machine', () => {
  const base = { DEFT_URL: 'http://localhost:3000', DEFT_EMAIL_GOOGLE_ID: 'a', DEFT_EMAIL_GOOGLE_SECRET: 'b' }, at = 'http://127.0.0.1:9';
  expect(readConfig({ ...base, DEFT_EMAIL_GOOGLE_AT: at }).google).toEqual({ id: 'a', secret: 'b', at });
  expect(readConfig(base).google).toEqual({ id: 'a', secret: 'b' });
  for (const env of [{ DEFT_EMAIL_GOOGLE_AT: 'https://google.example' }, { DEFT_EMAIL_GOOGLE_AT: at, DEFT_EMAIL_URL: 'https://mail.example' }, { DEFT_EMAIL_GOOGLE_AT: at, NODE_ENV: 'production' }]) expect(() => readConfig({ ...base, ...env })).toThrow('only for tests');
});
