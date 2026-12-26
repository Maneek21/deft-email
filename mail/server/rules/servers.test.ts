/** Rules with mailboxes that behave like the real ones: Dovecot, when it is installed, files into its folders, and the made-up Gmail into its labels. And a server that is killed in the middle. */
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { Label, RuleThen, RuleWhen } from '../../shared/types.ts';
import { startFakeGoogle, type FakeGoogle, type GoogleMailbox } from '../../test/fake-google/index.ts';
import { rig, until, type Page, type Rig } from '../../test/help/server.ts';
import { mime, otherClient, settings, truth } from '../providers/imap/test/other.ts';
import { mailServers, realServers, testNet, type Mail } from '../providers/imap/test/rig.ts';
import { PAUSE } from '../sync/keep.ts';
import type { Birth } from './test/child.ts';

const soon = PAUSE.ms, BEN = { name: 'Ben', email: 'ben@far.example' };
let one: Rig, maya: Page, id: string;
beforeEach(() => { PAUSE.ms = 50; });
afterEach(() => { PAUSE.ms = soon; });
const make = async (when: RuleWhen, then: RuleThen) => { const { status, body } = await maya.ask('newRule', { params: { id }, in: { key: randomUUID(), when, then } }); expect(status, JSON.stringify(body)).toBe(200); return body.rule; };
const label = async (name: string): Promise<Label> => (await maya.ask('makeLabel', { params: { id }, in: { name, color: null } })).body;
const file = () => one.store.mail(id), told = () => until(() => one.store.db.prepare('SELECT count(*) FROM wishes').pluck().get() === 0, 'the provider has not heard it', 20_000);
const look = () => one.deps.inside.emit('check', id);
const thread = (messageId: string) => file().byMessageId(messageId)[0]!.thread;
/** The server as a process of its own, killed when this says so. */
const killedWhen = (moment: () => Promise<unknown>) => one.restart(async () => {
  const birth: Birth = { config: one.config, ahead: one.clock.ahead }, child = fork(join(import.meta.dirname, 'test/child.ts'), [], { env: { ...process.env, KILL_BIRTH: JSON.stringify(birth) }, execArgv: [], stdio: ['ignore', 'ignore', 'inherit', 'ipc'] }), gone = new Promise<void>((done) => { child.once('exit', () => done()); });
  await Promise.race([moment(), gone.then(() => { throw new Error('the server ended by itself'); })]);
  child.kill('SIGKILL');
  await gone;
});
const again = () => { const { session, server } = maya; maya = one.page(session); maya.server = server; };

describe.skipIf(!realServers)('Dovecot', () => {
  let mail: Mail, other: Awaited<ReturnType<typeof otherClient>>;
  /** While mail moves, the server can tell of a row without what is in it. Then it is asked once more. */
  const read = async (): ReturnType<typeof truth> => { for (let tries = 0; ; tries++) try { const all = await truth(other); if (all.has(undefined!)) throw new Error('a mail without its name'); return all; } catch (error) { if (tries === 20) throw error; await new Promise((done) => setTimeout(done, 50)); } };
  const here = async () => new Map([...await read()].map(([name, { place, labels, unread, starred }]) => [name.replace(/^<|@[^ ]*/g, ''), [place, labels, unread ? '' : 'read', starred ? 'star' : ''].filter(Boolean).join(' ')]));
  const send = (name: string, subject: string, folder = 'INBOX') => other.append(folder, mime(name, { subject }), [], new Date());
  beforeEach(async () => {
    mail = await mailServers({ smtp: true }); other = await otherClient(mail);
    one = await rig({ config: { net: testNet() } }); maya = await one.signIn('u_maya');
    id = one.store.addMailbox({ person: one.person('u_maya'), kind: 'imap', name: 'Ana', email: mail.user, signIn: { ...settings(mail), net: undefined } });
    await one.live(id, 20_000);
  }, 40_000);
  afterEach(async () => { other.close(); await one.stop(); await mail.stop(); });

  test('mail goes into its folder with all that belongs to it, a person puts it back, and it stays there', async () => {
    const studio = await label('Studio');
    await make({ from: BEN, subject: 'plan' }, { label: studio.id, star: true }); await make({ subject: 'news' }, { place: 'out', read: true }); await make({ subject: 'club' }, { star: true });
    await send('a', 'The plan'); await send('b', 'News of the week'); await send('c', 'Club night'); await send('d', 'Something else');
    // The same mail lies in a folder already. That copy stays as it is.
    await send('e', 'Plan for two'); await other.append('Studio', mime('e', { subject: 'Plan for two' }), [], new Date());
    look();
    await until(async () => file().refs().length === 6 && (await here()).get('a') !== 'inbox', 'it was not filed', 20_000); await told();
    const all = await here();
    expect([all.get('a'), all.get('b'), all.get('c'), all.get('d')]).toEqual(['archive Studio star', 'archive read', 'inbox star', 'inbox']);
    expect([...all].filter(([name]) => name.startsWith('e')).map(([, stands]) => stands).sort()).toEqual(['archive Studio', 'archive Studio star']);
    expect((await maya.ask('putBack', { params: { id: thread('a@far.example') }, in: { id: randomUUID() } })).status).toBe(200);
    await told(); await one.restart(); again(); await one.live(id, 20_000); look();
    // One that came while the server was off is filed. The one that was put back stays.
    await send('f', 'Another plan'); look();
    await until(async () => (await here()).get('f') === 'archive Studio star', 'the new one was not filed', 20_000);
    expect((await here()).get('a')).toBe('inbox');
  }, 60_000);

  test('killed while it tells the server: every mail is filed once, and none is lost', async () => {
    await make({ from: BEN }, { label: (await label('Studio')).id, star: true });
    const N = 60;
    await killedWhen(async () => { for (let n = 0; n < N; n++) await send(`k${n}`, `Letter ${n}`); await until(async () => [...(await here()).values()].some((stands) => stands.startsWith('archive')), 'nothing was filed', 20_000); });
    again();
    await until(async () => { const all = await here(); return all.size === N && [...all.values()].every((stands) => stands === 'archive Studio star'); }, 'they were not all filed once', 30_000);
    await told();
    expect(one.store.db.prepare("SELECT count(DISTINCT n.message) AS mails, count(DISTINCT a.id) AS turns FROM actions a JOIN action_messages n ON n.action = a.id AND n.message <> n.thread WHERE a.what ->> 'do' = 'rule'").get()).toEqual({ mails: N, turns: N });
  }, 80_000);
});

describe('Gmail', () => {
  let google: FakeGoogle, box: GoogleMailbox;
  const stands = (subject: string) => { const mail = box.mails().find((it) => Buffer.from(it.raw).includes(`Subject: ${subject}\r\n`))!; return [mail.place, ...mail.labels.map((ref) => box.labels.find((it) => it.id === ref)!.name).sort(), ...(mail.unread ? [] : ['read']), ...(mail.starred ? ['star'] : [])].join(' '); };
  beforeEach(async () => {
    google = await startFakeGoogle(); google.behaviour.counts = false; box = google.account('maya@studio.example', 'Maya', ['Studio', 'Clients']);
    one = await rig({ config: { google: google.config } }); maya = await one.signIn('u_maya');
    const { goTo } = (await maya.ask('connect', { in: { kind: 'google', browser: maya.browser } })).body, back = await google.agree(goTo, box.email);
    id = (await maya.ask('connectFinish', { in: { code: back.searchParams.get('code'), state: back.searchParams.get('state'), browser: maya.browser } })).body.mailbox.id;
    await one.live(id);
  });
  afterEach(async () => { await one.stop(); await google.stop(); });
  const labels = (name: string) => file().labels().find((it) => it.name === name)!.id;

  test('mail gets its labels and leaves the inbox in one call, for each of them only its own mail', async () => {
    await make({ from: BEN }, { place: 'out', label: labels('Studio'), read: true }); await make({ from: BEN, subject: 'plan' }, { label: labels('Clients'), star: true });
    box.deliver({ from: BEN, subject: 'Hello' }); box.deliver({ from: BEN, subject: 'The plan' }); box.deliver({ subject: 'Not his' });
    look();
    await until(() => file().refs().length === 3, 'they did not come'); await told();
    expect([stands('Hello'), stands('The plan'), stands('Not his')]).toEqual(['archive Studio read', 'archive Clients Studio read star', 'inbox']);
    expect(box.calls.filter((it) => it.name === 'messages.modify').length).toBe(2);
  });

  test.each(['before', 'after'] as const)('killed while it tells Google, and Google has done it %s', async (how) => {
    await make({ from: BEN }, { place: 'out', star: true });
    const heard = () => google.heard.filter((it) => it.path === '/batch').length;
    await killedWhen(async () => { const n = heard(); box.deliver({ from: BEN, subject: 'Hello' }); google.behaviour.cut.push(...Array.from({ length: 50 }, () => ({ how, on: /batch/ }))); await until(() => (how === 'before' ? heard() > n || google.behaviour.cut.length < 50 : stands('Hello') !== 'inbox'), 'Google heard nothing'); });
    google.behaviour.cut.length = 0;
    again(); await told(); look();
    await until(() => stands('Hello') === 'archive star' && file().refs().length === 1, 'it was not filed');
    // Somebody puts it into the inbox in Gmail. No rule takes it away again.
    box.elsewhere(box.mails()[0]!.ref, { place: 'inbox' }); look();
    await until(() => file().byRef(file().refs()[0]!)!.place === 'inbox', 'it did not come back');
    await one.restart(); again(); await one.live(id); look(); await told();
    expect(stands('Hello')).toBe('inbox star');
  });
});
