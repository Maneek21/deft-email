/** The one time that a rule is offered: after the third time that somebody has filed mail of one sender in the same way. */
import { afterEach, beforeEach, expect, test } from 'vitest';
import { PAUSE } from '../sync/keep.ts';
import { BEA, INES, world, type World } from './test/world.ts';

const DAY = 86_400_000, soon = PAUSE.ms, OUT = { do: 'move', to: 'archive' };
let it: World;
beforeEach(async () => { PAUSE.ms = 20; it = await world('labels'); await it.live(); });
afterEach(async () => { await it.stop(); PAUSE.ms = soon; });
const mail = async (n: number, from = BEA, word = 'Mail') => { for (let i = 1; i <= n; i++) await it.comes({ subject: `${word} ${i}`, from }); };
const press = async (subject: string, what: object = OUT, as?: World['maya']) => (await it.act(subject, what, as)).offer;

test('after the third time, with what was done, and never again for this sender', async () => {
  await mail(5);
  expect([await press('Mail 1'), await press('Mail 2'), await press('Mail 3'), await press('Mail 4')]).toEqual([undefined, undefined, { mailbox: it.id, from: BEA, then: { place: 'out' } }, undefined]);
  const label = it.label('Studio').id, on = { do: 'label', label, on: true };
  for (const n of [1, 2, 3]) expect(await press(`Mail ${n}`, on)).toBeUndefined();
  await mail(3, INES, 'Plan');
  expect([await press('Plan 1', on), await press('Plan 2', { ...on, on: false }), await press('Plan 2', on), await press('Plan 3', on)]).toEqual([undefined, undefined, undefined, { mailbox: it.id, from: INES, then: { label } }]);
});
test('what was taken back, was long ago, was of several senders or was something else does not count', async () => {
  await mail(9); await mail(1, INES, 'Plan');
  await press('Mail 1'); await press('Mail 2', { do: 'star', star: true });
  await it.undo((await it.act('Mail 3', OUT)).id);
  it.one.clock.ahead += 15 * DAY;
  await press('Mail 4');
  const rows = ['Mail 5', 'Plan 1'].map((one) => it.row(one)!), both = await it.maya.ask('act', { in: { id: crypto.randomUUID(), threads: rows.map((row) => ({ id: row.id, seen: row.version })), ...OUT } });
  expect([both.body.offer, await press('Mail 6'), await press('Mail 7')]).toEqual([undefined, undefined, { mailbox: it.id, from: BEA, then: { place: 'out' } }]);
});
test('not where there is a rule for this sender, not by an agent, and not to somebody who may not make one', async () => {
  await it.one.signIn('u_hanne'); it.one.share(it.id, 'u_hanne', 'reply');
  const hanne = await it.one.signIn('u_hanne'), agent = it.one.agent('u_maya', ['read', 'file'], [it.id]), helper = it.one.inside(agent.key);
  helper.server = it.maya.server;
  await mail(7); await mail(3, INES, 'Plan');
  for (const as of [hanne, helper]) for (const n of as === hanne ? [1, 2, 3] : [4, 5, 6]) expect(await press(`Mail ${n}`, OUT, as)).toBeUndefined();
  // They have been filed all the same.
  for (const n of [1, 2, 3, 4, 5, 6]) expect(it.stands(`Mail ${n}`)).toBe('archive');
  await it.make({ from: { domain: 'harbour.example' }, list: true }, { star: true });
  for (const n of [1, 2, 3]) expect(await press(`Plan ${n}`)).toBeUndefined();
});
