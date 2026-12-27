/** A rule that gives threads to somebody: new mail, what lies in the inbox, what somebody has already, and whoever may not have it any more. */
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { Page } from '../../test/help/server.ts';
import { PAUSE } from '../sync/keep.ts';
import { BEA, INES, world, type World } from './test/world.ts';

let it: World, jonas: Page;
beforeEach(() => { PAUSE.ms = 20; });
afterEach(async () => { await it.stop(); });
/** Jonas may answer in the mailbox, and Hanne may not open it. */
async function begin(style: 'labels' | 'folders' = 'labels') {
  it = await world(style);
  jonas = await it.one.signIn('u_jonas'); await it.one.signIn('u_hanne');
  it.one.share(it.id, 'u_jonas', 'reply');
  await it.live();
}
const owner = (subject: string) => it.row(subject)!.owner, make = (then: object, more: object = {}, when: object = { from: BEA }) => it.make(when, then, more);
const asked = async (then: object) => { const { status, body } = await it.maya.ask('newRule', { params: { id: it.id }, in: { key: randomUUID(), when: { from: BEA }, then } }); return [status, body.error?.code]; };

describe.each(['labels', 'folders'] as const)('a mailbox with %s', (style) => {
  test('mail that comes from then on is given to them, in the step in which it comes, and what somebody has is left alone', async () => {
    await begin(style);
    await it.comes({ subject: 'Before', from: BEA });
    await make({ give: 'u_jonas', star: true });
    await it.comes({ subject: 'After', from: BEA, messageId: 'after@x.example' }); await it.comes({ subject: 'Of another', from: INES });
    expect([owner('Before'), owner('After'), owner('Of another')]).toEqual([null, 'u_jonas', null]);
    expect((await jonas.ask('threads', { in: { where: 'mine' } })).body.total).toBe(1);
    await it.act('After', { do: 'own', person: 'u_maya' });
    await it.comes({ subject: 'Re: After', from: BEA, messageId: 'again@x.example', answers: ['after@x.example'] });
    expect([owner('Re: After'), it.stands('Re: After')]).toEqual(['u_maya', 'inbox star']);
    // One that nobody has any more is given again with the next mail.
    await it.act('After', { do: 'own', person: null });
    await it.comes({ subject: 'Re: After, once more', from: BEA, messageId: 'more@x.example', answers: ['after@x.example'] });
    expect(owner('Re: After, once more')).toBe('u_jonas');
  });
});

test('what lies in the inbox goes with it when that is asked for, as one press that one undo takes back. Whoever is given it hears it from the one who pressed', async () => {
  await begin();
  for (const subject of ['One', 'Two', 'Three']) await it.comes({ subject, from: BEA });
  await it.act('Three', { do: 'own', person: 'u_maya' });
  expect((await it.maya.ask('tryRule', { params: { id: it.id }, in: { when: { from: BEA }, then: { give: 'u_jonas' } } })).body).toMatchObject({ count: 3, inbox: 2 });
  const stream = await jonas.listen(it.one.deps.events.newest()), { did } = await make({ give: 'u_jonas' }, { now: randomUUID() });
  expect([did!.filed, owner('One'), owner('Two'), owner('Three')]).toEqual([2, 'u_jonas', 'u_jonas', 'u_maya']);
  let given; do given = (await stream.next())!.event; while (given.is !== 'given');
  expect(given).toEqual({ is: 'given', by: 'u_maya', threads: expect.arrayContaining([it.row('One')!.id, it.row('Two')!.id]) });
  await stream.stop();
  await it.undo(did!.id);
  expect([owner('One'), owner('Two'), owner('Three')]).toEqual([null, null, 'u_maya']);
});

test('of two rules the upper one gives it, and the thread says so and can be put back', async () => {
  await begin();
  await make({ give: 'u_maya', read: true }); await make({ give: 'u_jonas' });
  await it.comes({ subject: 'Which paper?', from: BEA });
  expect(owner('Which paper?')).toBe('u_jonas');
  const { ruled } = await it.thread('Which paper?');
  expect(ruled).toMatchObject({ did: { give: 'u_jonas', read: true } });
  expect(ruled!.rules).toHaveLength(2);
  const back = randomUUID();
  expect((await it.putBack('Which paper?', undefined, back)).status).toBe(200);
  expect([owner('Which paper?'), it.stands('Which paper?'), (await it.thread('Which paper?')).ruled]).toEqual([null, 'inbox', undefined]);
  await it.undo(back);
  expect(owner('Which paper?')).toBe('u_jonas');
  // Somebody has given it on since: that is nothing of the rule any more.
  await it.act('Which paper?', { do: 'own', person: 'u_maya' });
  expect((await it.thread('Which paper?')).ruled!.did).toEqual({ read: true });
});

test('together with a heading both are put back at once', async () => {
  await begin();
  await make({ give: 'u_jonas', place: 'needs' });
  await it.comes({ subject: 'Which paper?', from: BEA, text: 'Hello.' });
  expect(it.row('Which paper?')).toMatchObject({ owner: 'u_jonas', group: 'needs' });
  expect((await it.thread('Which paper?')).ruled!.did).toEqual({ give: 'u_jonas', place: 'needs' });
  await it.putBack('Which paper?');
  expect(it.row('Which paper?')).toMatchObject({ owner: null, group: expect.not.stringMatching('needs') });
});

test('only to somebody who may answer in this shared mailbox, and only by whoever manages it', async () => {
  await begin();
  expect([await asked({ give: 'u_jonas' }), await asked({ give: 'u_hanne' }), await asked({ give: 'u_nobody' })]).toEqual([[200, undefined], [409, 'not-allowed'], [409, 'not-allowed']]);
  it.one.share(it.id, 'u_hanne', 'sort');
  expect(await asked({ give: 'u_hanne' })).toEqual([409, 'not-allowed']);
  expect((await jonas.ask('newRule', { params: { id: it.id }, in: { key: randomUUID(), when: { from: BEA }, then: { give: 'u_jonas' } } })).status).toBe(404);
  // In a mailbox of one person there is nobody to give anything to.
  const own = it.one.connect('u_maya', 'only@studio.example');
  expect((await it.maya.ask('newRule', { params: { id: own.id }, in: { key: randomUUID(), when: { from: BEA }, then: { give: 'u_maya' } } })).body.error.code).toBe('not-allowed');
});

test('when they may not answer there any more the rule says so, gives them nothing and does the rest', async () => {
  await begin();
  await make({ give: 'u_jonas', star: true });
  const [before] = await it.rules();
  expect(before!.gives).toEqual({ name: expect.stringMatching(/^Jonas/), gone: false });
  const after = it.one.deps.events.newest(), list = (await it.maya.ask('access', { params: { id: it.id } })).body.list;
  await it.maya.ask('setAccess', { params: { id: it.id }, in: { people: [{ id: 'u_hanne', may: 'reply' }], from: list } });
  // An open page looks again.
  const stream = await it.maya.listen(after); let is; do is = (await stream.next())!.event.is; while (is !== 'rules'); await stream.stop();
  const [rule] = await it.rules();
  expect([rule!.gives, rule!.gone, rule!.on]).toEqual([{ name: expect.stringMatching(/^Jonas/), gone: true }, false, true]);
  await it.comes({ subject: 'Which paper?', from: BEA });
  expect([owner('Which paper?'), it.stands('Which paper?')]).toEqual([null, 'inbox star']);
  // Other words for it want somebody who may. To switch it off and on does not.
  const change = async (given: object) => (await it.maya.ask('changeRule', { params: { id: rule!.id }, in: given })).status;
  expect([await change({ when: { from: INES }, seen: rule!.version }), await change({ on: false }), await change({ on: true }), await change({ then: { give: 'u_hanne', star: true }, seen: rule!.version })]).toEqual([409, 200, 200, 200]);
  await it.comes({ subject: 'And this one', from: BEA });
  expect(owner('And this one')).toBe('u_hanne');
});

test('a guest reads the rules, and of whom they give to only those whom Deft shows them', async () => {
  await begin();
  const gil = await it.one.signIn('u_gil');
  it.one.share(it.id, 'u_gil', 'read');
  await make({ give: 'u_jonas' });
  await it.comes({ subject: 'Which paper?', from: BEA });
  expect((await it.rules(gil))[0]).toMatchObject({ then: { give: 'somebody' }, gives: { name: 'a colleague', gone: false } });
  expect(JSON.stringify([await it.rules(gil), await it.thread('Which paper?', gil)])).not.toMatch(/jonas/i);
});
