/** "Send and archive": the thread leaves the inbox with the answer. The provider is asked for it only when the mail has gone for certain, and only for what the person saw. */
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { Outgoing, ThreadRow } from '../../shared/types.ts';
import { startFakeDeft } from '../../test/fake-deft/index.ts';
import { until } from '../../test/help/server.ts';
import { folder, storeIn } from '../../test/help/store.ts';
import { settleAfterRestore } from '../store/restore.ts';
import { BEA, INES, world, type World } from '../rules/test/world.ts';
import { PAUSE } from '../sync/keep.ts';
import type { Birth } from './test/leaves.ts';

const soon = PAUSE.ms, HOUR = 3_600_000;
let it: World;
beforeEach(() => { PAUSE.ms = 20; });
afterEach(async () => { await it?.stop(); PAUSE.ms = soon; });

const row = (): ThreadRow => it.row('Plan')!;
/** What the lists say, and not only the row. */
const inbox = async (): Promise<string[]> => (await it.maya.ask('threads', { in: { where: 'inbox' } })).body.threads.map((one: ThreadRow) => one.subject);
const wishes = () => it.one.store.db.prepare('SELECT count(*) FROM wishes').pluck().get();
const out = (id: string) => it.one.store.db.prepare('SELECT state, archive FROM outgoing WHERE id = ?').get(id) as { state: string; archive: number | null };
async function answer(more: object = {}, html = '<p>Yes, on Monday.</p>'): Promise<Outgoing> {
  const { id: thread, version } = row(), { messages } = await it.thread('Plan');
  const draft = (await it.maya.ask('newDraft', { in: { key: randomUUID(), mode: 'reply', mailbox: it.id, thread, answers: messages.findLast((one) => !one.mine)!.id, to: [BEA], subject: 'Re: Plan', html } })).body;
  const { status, body } = await it.maya.ask('send', { params: { id: draft.id }, in: { revision: draft.revision, key: randomUUID(), seen: version, archive: true, ...more } });
  if (status !== 200) throw new Error(JSON.stringify(body));
  return body;
}
const goes = () => { it.one.clock.ahead += 60_000; it.one.deps.inside.emit('outgoing', it.id); };
const plan = () => it.comes({ subject: 'Plan', text: 'Can you come on Monday?', messageId: 'plan@x.example', at: it.one.now() - HOUR });
const again = (text = 'And bring the keys.') => it.box.deliver({ from: BEA, subject: 'Plan', text, answers: ['plan@x.example'], messageId: `again-${randomUUID()}@x.example` });
const mails = () => it.file().messages(row().id).filter((one) => !one.mine).map((one) => one.remotePlace);

describe.each(['labels', 'folders'] as const)('with %s', (style) => {
  beforeEach(async () => { it = await world(style); await it.live(); await plan(); });

  test('the thread leaves the inbox at the press, for every page, and the provider hears of it when the mail has gone', async () => {
    expect(await inbox()).toEqual(['Plan']);
    const sent = await answer();
    expect(sent).toMatchObject({ state: 'held', archive: true });
    expect([row().places, await inbox(), wishes(), it.there('Plan')]).toEqual([['archive'], [], 0, 'inbox']);
    await it.looked();
    expect([row().places, it.there('Plan'), it.box.went.length]).toEqual([['archive'], 'inbox', 0]);
    goes();
    await until(() => it.there('Plan').startsWith('archive'), 'the provider did not archive it');
    expect([it.box.went.length, out(sent.id)]).toEqual([1, { state: 'accepted', archive: null }]);
    await it.settled();
    expect([row().places.toSorted(), await inbox()]).toEqual([['archive', 'sent'], []]);
    // It is done once: what the person puts back afterwards stays there, also over a new start.
    await it.act('Plan', { do: 'move', to: 'inbox' });
    await it.settled();
    await it.restart();
    await it.live();
    expect([await inbox(), it.there('Plan')]).toEqual([['Plan'], 'inbox']);
  });

  test('taken back in the undo time: it is in the inbox again, and nothing was ever archived', async () => {
    const { id } = await answer();
    expect((await it.maya.ask('takeBack', { params: { id } })).status).toBe(200);
    expect([row().places, await inbox(), wishes()]).toEqual([['inbox'], ['Plan'], 0]);
    goes();
    await it.looked();
    expect([await inbox(), it.there('Plan'), it.box.went.length]).toEqual([['Plan'], 'inbox', 0]);
  });

  test('refused by the provider: the same, with the draft', async () => {
    it.box.behaviour.people[BEA.email] = 'refused';
    const { id } = await answer();
    goes();
    await until(() => out(id).state === 'refused');
    await it.looked();
    expect([row().places, await inbox(), it.there('Plan'), wishes()]).toEqual([['inbox'], ['Plan'], 'inbox', 0]);
    expect((await it.maya.ask('drafts')).body.drafts).toHaveLength(1);
  });

  test('nobody knows whether it went: it is in the inbox until somebody says so', async () => {
    Object.assign(it.box.behaviour, { loseSendAnswer: true, noSentCopy: true, cannotSearchSent: true });
    const { id } = await answer();
    goes();
    await until(() => out(id).state === 'unsure');
    await it.looked();
    expect([row().places, await inbox(), it.there('Plan'), wishes()]).toEqual([['inbox'], ['Plan'], 'inbox', 0]);
    expect((await it.maya.ask('settle', { params: { id }, in: { key: randomUUID(), say: 'it-went' } })).status).toBe(200);
    expect(await inbox()).toEqual([]);
    await until(() => it.there('Plan').startsWith('archive'), 'the word of the person did not count');
  });

  test('an answer that comes in during the undo time stays in the inbox, and only what was seen is archived', async () => {
    const { id } = await answer();
    again();
    await until(() => row().count === 2 || mails().length === 2, 'the second mail did not come');
    expect([row().places.includes('inbox'), await inbox()]).toEqual([true, ['Plan']]);
    goes();
    await until(() => out(id).state === 'accepted' && out(id).archive === null);
    await it.settled();
    expect([mails(), await inbox()]).toEqual([['archive', 'inbox'], ['Plan']]);
  });

  test('for a later hour it leaves the inbox when the mail goes, and not before', async () => {
    const { id } = await answer({ at: it.one.now() + 3 * HOUR });
    expect([out(id).state, row().places, await inbox()]).toEqual(['scheduled', ['inbox'], ['Plan']]);
    it.one.clock.ahead += 3 * HOUR;
    goes();
    await until(() => it.there('Plan').startsWith('archive'));
    expect(await inbox()).toEqual([]);
  });

  test('what somebody does with the thread meanwhile counts, and the answer takes nothing along any more', async () => {
    const { id } = await answer();
    await it.act('Plan', { do: 'move', to: 'inbox' });
    expect([row().places, await inbox(), out(id).archive]).toEqual([['inbox'], ['Plan'], null]);
    goes();
    await until(() => out(id).state === 'accepted');
    await it.settled();
    expect(it.there('Plan')).toBe('inbox');
  });
});

describe('at the edges', () => {
  beforeEach(async () => { it = await world('labels'); await it.live(); await plan(); });

  test('without the wish everything is as it was, and a new mail or one in no thread has none', async () => {
    const { archive } = await answer({ archive: false });
    expect([archive, row().places]).toEqual([undefined, ['inbox']]);
    goes();
    await until(() => it.box.went.length === 1);
    await it.settled();
    expect(await inbox()).toEqual(['Plan']);
    const draft = (await it.maya.ask('newDraft', { in: { key: randomUUID(), mode: 'new', mailbox: it.id, to: [BEA], subject: 'New', html: '<p>Hi</p>' } })).body;
    expect((await it.maya.ask('send', { params: { id: draft.id }, in: { revision: draft.revision, key: randomUUID(), archive: true } })).body.archive).toBeUndefined();
  });

  test('some did not get it: it waits in the inbox until the person has said what becomes of them', async () => {
    it.box.behaviour.people[INES.email] = 'refused';
    const { id: thread, version } = row(), { messages } = await it.thread('Plan');
    const draft = (await it.maya.ask('newDraft', { in: { key: randomUUID(), mode: 'reply', mailbox: it.id, thread, answers: messages[0]!.id, to: [BEA, INES], subject: 'Re: Plan', html: '<p>Yes.</p>' } })).body;
    const { id } = (await it.maya.ask('send', { params: { id: draft.id }, in: { revision: draft.revision, key: randomUUID(), seen: version, archive: true } })).body;
    goes();
    await until(() => out(id).state === 'partly');
    expect([await inbox(), it.there('Plan')]).toEqual([['Plan'], 'inbox']);
    // Sent again to the one who did not get it, the wish goes with that mail.
    it.box.behaviour.people = {};
    const next = (await it.maya.ask('settle', { params: { id }, in: { key: randomUUID(), say: 'send-again' } })).body.outgoing;
    expect([next.archive, out(id).archive, it.there('Plan')]).toEqual([true, null, 'inbox']);
    goes();
    await until(() => it.there('Plan').startsWith('archive'));
    expect(it.box.went).toHaveLength(2);
  });

  test('a snoozed thread that is answered so sleeps no more', async () => {
    await it.act('Plan', { do: 'snooze', until: it.one.now() + 24 * HOUR });
    await answer();
    expect([row().places, row().snoozedUntil]).toEqual([['archive'], null]);
    goes();
    await until(() => it.there('Plan').startsWith('archive'));
    it.one.clock.ahead += 25 * HOUR;
    await it.looked();
    expect([await inbox(), it.one.store.db.prepare('SELECT count(*) FROM snoozes').pluck().get()]).toEqual([[], 0]);
  });

  test('an agent asks for it and nothing leaves the inbox before the press of the person', async () => {
    const { id: thread } = row(), { messages } = await it.thread('Plan'), agent = it.one.agent('u_maya', ['read', 'draft'], [it.id]), inside = it.one.inside(agent.key, it.maya.server);
    const draft = (await inside.ask('newDraft', { in: { key: randomUUID(), mode: 'reply', mailbox: it.id, thread, answers: messages[0]!.id, to: [BEA], subject: 'Re: Plan', html: '<p>Yes.</p>' } })).body;
    expect((await inside.ask('send', { params: { id: draft.id }, in: { revision: draft.revision, key: randomUUID(), archive: true } })).status).toBeGreaterThanOrEqual(400);
    expect([await inbox(), it.box.went.length]).toEqual([['Plan'], 0]);
    expect((await it.maya.ask('send', { params: { id: draft.id }, in: { revision: draft.revision, key: randomUUID(), seen: row().version, archive: true } })).status).toBe(200);
    expect(await inbox()).toEqual([]);
  });

  test('a colleague in a shared mailbox sees it leave too, and it is back for both', async () => {
    const jonas = await it.one.signIn('u_jonas'), theirs = async () => (await jonas.ask('threads', { in: { where: 'inbox' } })).body.threads.length;
    it.one.share(it.id, 'u_jonas', 'reply');
    const { id } = await answer();
    expect(await theirs()).toBe(0);
    await it.maya.ask('takeBack', { params: { id } });
    expect(await theirs()).toBe(1);
  });

  test('after a restore no old press archives anything', () => {
    const { db } = it.one.store;
    return answer().then(({ id }) => { settleAfterRestore(db, it.one.now()); expect(out(id)).toEqual({ state: 'on-hold', archive: null }); });
  });
});

test.each(['labels', 'folders'] as const)('the server is killed between the mail that went and the archiving: with %s the next one archives it, and nothing goes twice', { timeout: 60_000 }, async (style) => {
  const place = folder(), deft = await startFakeDeft(), at = Date.now() - HOUR;
  /** One server from its start to its end, and what it had to say. */
  const live = (kill: boolean) => new Promise<{ said: string[]; signal: string | null }>((done, fail) => {
    const child = fork(join(import.meta.dirname, 'test/leaves.ts'), [], { env: { ...process.env, LEAVES_BIRTH: JSON.stringify({ path: place.path, url: deft.url, style, kill, at } satisfies Birth) }, execArgv: [], stdio: ['ignore', 'pipe', 'inherit', 'ipc'] });
    let said = '';
    child.stdout!.on('data', (text) => { said += String(text); });
    child.once('error', fail).once('close', (_, signal) => done({ said: said.trim().split('\n'), signal }));
  });
  try {
    expect(await live(true)).toEqual({ signal: 'SIGKILL', said: ['held archive', 'went 1'] });
    // What the first one has left on the disk: it went, and the thread is still to be archived.
    const store = storeIn(place.path), left = store.db.prepare('SELECT state, archive IS NOT NULL AS wants, (SELECT count(*) FROM wishes) AS wishes FROM outgoing').get();
    store.close();
    expect(left).toEqual({ state: 'accepted', wants: 1, wishes: 0 });
    // The world outside begins anew with each process: the mail that went is counted in the first one, and none goes in the second.
    expect(await live(false)).toEqual({ signal: null, said: ['archived here', 'archived there, inbox 0, went 0'] });
  } finally { await deft.stop(); place.remove(); }
});
