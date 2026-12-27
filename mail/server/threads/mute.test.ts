/** A muted thread, with both kinds of made-up mailbox: new mail in it skips the inbox and nobody is told, until somebody has something to do with it again. */
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { ThreadRow } from '../../shared/types.ts';
import { until, type Page } from '../../test/help/server.ts';
import { BEA, INES, world, type World } from '../rules/test/world.ts';
import { PAUSE } from '../sync/keep.ts';

const soon = PAUSE.ms, HOUR = 3_600_000;
let it: World;
beforeEach(() => { PAUSE.ms = 20; });
afterEach(async () => { await it?.stop(); PAUSE.ms = soon; });

const row = () => it.row('Plan')!, thread = () => row().id;
const list = async (where: string, page: Page = it.maya): Promise<string[]> => (await page.ask('threads', { in: { where } })).body.threads.map((one: ThreadRow) => one.subject);
const found = async (q: string): Promise<string[]> => (await it.maya.ask('search', { in: { q } })).body.hits.map((one: { thread: ThreadRow }) => one.thread.subject);
let count = 0;
/** Somebody writes in the thread, and it is here. */
async function writes(more: Parameters<World['box']['deliver']>[0] = {}) {
  const messageId = more.messageId ?? `more-${++count}@x.example`, ref = it.box.deliver({ from: BEA, subject: 'Plan', text: 'One more thing.', answers: ['plan@x.example'], ...more, messageId });
  await until(() => it.file().byMessageId(messageId).length > 0, 'it did not come');
  return { ref, here: () => it.file().byMessageId(messageId)[0]!, there: () => it.box.mails().find((one) => one.messageId === messageId)!.place };
}
const mute = (on = true, page?: Page) => it.act('Plan', { do: 'mute', on }, page);
const answer = async (text = '<p>Good.</p>') => {
  const { messages } = await it.thread('Plan');
  const draft = (await it.maya.ask('newDraft', { in: { key: randomUUID(), mode: 'reply', mailbox: it.id, thread: thread(), answers: messages.findLast((one) => !one.mine)!.id, to: [BEA], subject: 'Re: Plan', html: text } })).body;
  expect((await it.maya.ask('send', { params: { id: draft.id }, in: { revision: draft.revision, key: randomUUID() } })).status).toBe(200);
  it.one.clock.ahead += 60_000;
  it.one.deps.inside.emit('outgoing', it.id);
  await until(() => it.box.went.length > 0, 'it did not go');
};

describe.each(['labels', 'folders'] as const)('with %s', (style) => {
  beforeEach(async () => { it = await world(style); await it.live(); await it.comes({ subject: 'Plan', messageId: 'plan@x.example', at: it.one.now() - HOUR }); });

  test('it leaves the inbox, and so does what comes after, before any page or device hears of it. The provider is asked once for each mail', async () => {
    const events = await it.maya.listen(it.one.deps.events.newest());
    await mute();
    expect([row(), await list('inbox')]).toMatchObject([{ places: ['archive'], muted: true }, []]);
    await it.settled();
    const { apply = 0 } = it.box.calls, mail = await writes();
    expect([mail.here().place, row().muted, await list('inbox')]).toEqual(['archive', true, []]);
    await it.settled();
    expect([mail.there(), it.there('Plan'), (it.box.calls.apply ?? 0) - apply]).toEqual(['archive', 'archive', 1]);
    const told = events.heard.flatMap(({ event }) => (event.is === 'threads' ? [{ rows: event.rows, arrived: event.arrived }] : [])), after = told.slice(told.findIndex((one) => one.rows.some((x) => x.muted)));
    expect(after.flatMap((one) => one.arrived)).toEqual([]);
    expect(after.flatMap((one) => one.rows).filter((one) => one.places.includes('inbox'))).toEqual([]);
    await events.stop();
    expect(await found('is:muted')).toEqual(['Plan']);
    expect([await found('is:muted -is:muted'), await found('-is:muted plan')]).toEqual([[], []]);
  });

  test('undo puts back both, and "Unmute" puts back nothing', async () => {
    const { id } = await mute();
    await it.settled();
    expect((await it.undo(id)).body.threads).toEqual([{ id: thread(), ok: true, text: null }]);
    expect([row().muted, await list('inbox')]).toEqual([undefined, ['Plan']]);
    await it.settled();
    expect(it.there('Plan')).toBe('inbox');
    await mute();
    await it.settled();
    const off = await mute(false);
    expect([row().muted, await list('inbox')]).toEqual([undefined, []]);
    // What comes now is new mail as ever.
    await writes();
    expect(await list('inbox')).toEqual(['Plan']);
    expect((await it.undo(off.id)).status).toBe(200);
    expect(row().muted).toBe(true);
  });

  test('it ends when somebody writes in it, from here or from another program, and what went before that ends nothing', async () => {
    await answer();
    await mute();
    // Its copy comes into Sent only now.
    await it.settled();
    await until(() => it.box.mails('sent').length === 1 && it.file().messages(thread()).some((one) => one.remotePlace === 'sent'), 'the copy did not come');
    expect(row().muted).toBe(true);
    it.one.clock.ahead += 5000;
    const mine = await writes({ place: 'sent', from: { name: 'Maya Lindqvist', email: 'maya@studio.example' }, to: [BEA] });
    expect([mine.here().place, row().muted]).toEqual(['sent', undefined]);
    await writes();
    expect(await list('inbox')).toEqual(['Plan']);
    it.one.clock.ahead += 5000;
    await mute();
    it.box.went.length = 0;
    await answer('<p>And this.</p>');
    await until(() => row().muted === undefined, 'our own answer did not end it');
  });

  test('it ends when it is put back into the inbox, here or in another program, and when a time is chosen for it', async () => {
    await mute();
    await it.settled();
    await it.act('Plan', { do: 'move', to: 'inbox' });
    expect(row().muted).toBeUndefined();
    await mute();
    await it.settled();
    it.box.elsewhere(it.box.mails('archive')[0]!.ref, { place: 'inbox' });
    await it.looked();
    expect([row().muted, await list('inbox')]).toEqual([undefined, ['Plan']]);
    await mute();
    await it.settled();
    await it.act('Plan', { do: 'snooze', until: it.one.now() + HOUR });
    expect([row().muted, row().places]).toEqual([undefined, ['snoozed']]);
    it.one.clock.ahead += 2 * HOUR;
    await until(async () => { it.one.deps.inside.emit('check', it.id); return (await list('inbox')).length === 1; }, 'it did not come back');
  });

  test('a snoozed thread that is muted does not come back', async () => {
    await it.act('Plan', { do: 'snooze', until: it.one.now() + HOUR });
    await mute();
    expect([row().places, row().snoozedUntil]).toEqual([['archive'], null]);
    it.one.clock.ahead += 2 * HOUR;
    await it.settled();
    await writes();
    expect([await list('inbox'), await list('snoozed'), row().muted]).toEqual([[], [], true]);
  });

  test('a rule does its part all the same, and what it has filed is not moved once more', async () => {
    const studio = it.label('Studio').id;
    await it.make({ from: BEA }, { label: studio, star: true });
    await mute();
    await it.settled();
    const { apply = 0 } = it.box.calls, mail = await writes();
    await it.settled();
    expect([mail.there(), mail.here().labels, mail.here().starred]).toEqual(['archive', [studio], true]);
    // A folder has taken it out of the inbox. A label has not, so there the way into the archive is a second thing.
    expect((it.box.calls.apply ?? 0) - apply).toBe(style === 'folders' ? 1 : 2);
    expect((await it.thread('Plan')).ruled).toMatchObject({ did: { label: studio, star: true } });
  });

  test('whoever waits for an answer is told all the same that there is none', async () => {
    await answer();
    await it.settled();
    await until(() => it.file().messages(thread()).some((one) => one.remotePlace === 'sent'));
    await it.act('Plan', { do: 'remind', at: it.one.now() + HOUR });
    await mute();
    await it.settled();
    expect(await list('inbox')).toEqual([]);
    it.one.clock.ahead += 2 * HOUR;
    await until(async () => { it.one.deps.inside.emit('check', it.id); return (await list('inbox')).length === 1; }, 'nobody was told');
    expect(row().muted).toBe(true);
  });

  test('it holds over a new start and when the mailbox is filled anew', async () => {
    await mute();
    await it.settled();
    await it.restart();
    await it.live();
    it.one.store.emptyMailbox(it.id);
    it.one.store.changeMailbox(it.id, { health: { state: 'filling', done: 0, total: null } });
    await it.live();
    await until(() => it.row('Plan')?.muted, 'it is not known any more');
    await writes();
    expect(await list('inbox')).toEqual([]);
  });
});

describe('who', () => {
  beforeEach(async () => { it = await world('labels'); await it.live(); await it.comes({ subject: 'Plan', messageId: 'plan@x.example', at: it.one.now() - HOUR }); });

  test('in a shared mailbox it counts for everybody, whoever may archive may do it, and a note that names somebody ends it', async () => {
    const jonas = await it.one.signIn('u_jonas'), hanne = await it.one.signIn('u_hanne');
    it.one.share(it.id, 'u_jonas', 'sort'); it.one.share(it.id, 'u_hanne', 'read');
    const { status } = await hanne.ask('act', { in: { id: randomUUID(), threads: [{ id: thread(), seen: row().version }], do: 'mute', on: true } });
    expect([status, row().muted]).toEqual([404, undefined]);
    await mute(true, jonas);
    await writes();
    expect([await list('inbox'), await list('inbox', hanne), row().muted]).toEqual([[], [], true]);
    const note = (mentions: string[]) => it.maya.ask('addNote', { params: { id: thread() }, in: { key: randomUUID(), text: 'Look at this.', mentions, shared: true } });
    expect((await note([])).status).toBe(200);
    expect(row().muted).toBe(true);
    await note(['u_jonas']);
    expect(row().muted).toBeUndefined();
    // Given to somebody it ends too, and an undo brings back both.
    await mute(true, jonas);
    const id = randomUUID(), give = (person: string | null, id = randomUUID()) => it.maya.ask('act', { in: { id, threads: [{ id: thread(), seen: row().version }], do: 'own', person } });
    expect([(await give(null)).status, row().muted]).toEqual([200, true]);
    expect([(await give('u_maya', id)).status, row().owner, row().muted]).toEqual([200, 'u_maya', undefined]);
    expect([(await it.maya.ask('undo', { params: { id } })).status, row().owner, row().muted]).toEqual([200, null, true]);
    await give('u_maya');
    await writes({ from: INES });
    expect(await list('inbox', hanne)).toEqual(['Plan']);
  });

  test('an agent may not, and leaves a muted thread muted', async () => {
    const agent = it.one.agent('u_maya', ['read', 'file'], [it.id]), inside = it.one.inside(agent.key, it.maya.server), does = (what: object) => inside.ask('act', { in: { id: randomUUID(), threads: [{ id: thread(), seen: row().version }], ...what } });
    expect([(await does({ do: 'mute', on: true })).status, row().muted]).toEqual([403, undefined]);
    await mute();
    await it.settled();
    expect((await does({ do: 'mute', on: false })).status).toBe(403);
    expect((await does({ do: 'move', to: 'inbox' })).status).toBe(200);
    expect([row().muted, await list('inbox')]).toEqual([true, ['Plan']]);
    // What an agent puts to sleep in it does not come back either.
    expect((await does({ do: 'snooze', until: it.one.now() + HOUR })).status).toBe(200);
    it.one.clock.ahead += 2 * HOUR;
    await it.looked();
    expect([await list('inbox'), it.one.store.db.prepare('SELECT count(*) FROM snoozes WHERE back_at IS NULL').pluck().get()]).toEqual([[], 0]);
  });

  test.each(['Plan', 'Re: Plan'])('two threads that turn out to be one are muted when one of them was: %s', async (one) => {
    await it.stop();
    it = await world('folders');
    await it.live();
    await it.comes({ subject: 'Plan', messageId: 'plan@x.example', at: it.one.now() - 3 * HOUR });
    // An answer to a mail that is not here yet stands alone.
    await it.comes({ subject: 'Re: Plan', messageId: 'third@x.example', answers: ['second@x.example'], at: it.one.now() - HOUR });
    expect(it.row('Re: Plan')!.id).not.toBe(thread());
    // Something was done to both, so either name can be the one that stays.
    for (const subject of ['Plan', 'Re: Plan']) await it.act(subject, { do: 'group', group: 'needs' });
    await it.act(one, { do: 'mute', on: true });
    await writes({ messageId: 'second@x.example', answers: ['plan@x.example'], at: it.one.now() - 2 * HOUR });
    await until(() => row().count === 3, 'they did not become one');
    expect([row().muted, it.one.store.db.prepare('SELECT thread FROM mutes').pluck().all()]).toEqual([true, [thread()]]);
  });
});
