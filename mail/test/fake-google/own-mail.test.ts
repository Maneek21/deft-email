/** Our own mail in the inbox at Google: archived it lies in Sent, because Google never takes that label off. Here it stands where it truly lies, also when the answer to the change was lost. */
import { afterEach, beforeEach, expect, test } from 'vitest';
import { hurry } from '../../server/providers/gmail/test/world.ts';
import { PAUSE } from '../../server/sync/keep.ts';
import { rig, until, type Page, type Rig } from '../help/server.ts';
import { startFakeGoogle, type FakeGoogle, type GoogleMailbox } from './index.ts';

const EMAIL = 'own@studio.example', ME = { name: 'Maya Lindqvist', email: EMAIL };
let one: Rig, google: FakeGoogle, box: GoogleMailbox, maya: Page, id: string;
beforeEach(async () => {
  PAUSE.ms = 20;
  hurry(EMAIL);
  google = await startFakeGoogle();
  google.behaviour.counts = false;
  box = google.account(EMAIL, ME.name);
  one = await rig({ config: { google: google.config } });
  maya = await one.signIn('u_maya');
});
afterEach(async () => { await one.stop(); await google.stop(); });

const file = () => one.store.mail(id);
/** What we wrote to ourselves lies in the inbox and in Sent, and is one mail there. */
const both = (subject: string) => { const ref = box.deliver({ from: ME, subject, place: 'sent' }); box.elsewhere(ref, { place: 'inbox' }); return ref; };
const live = async () => { id = one.store.addMailbox({ person: one.person('u_maya'), kind: 'gmail', name: 'Maya', email: EMAIL, signIn: { refresh: google.grant(EMAIL) }, can: { labels: true, searchAll: true } }); one.deps.inside.emit('mailbox', id); await until(() => one.store.mailbox(id)!.health.state === 'live' && file().state<{ over: boolean }>('fill')?.over, 'it did not fill'); };
const archive = async (refs: string[]) => expect((await maya.ask('act', { in: { id: crypto.randomUUID(), do: 'move', to: 'archive', threads: refs.map((ref) => { const { thread } = file().byRef(ref)!; return { id: thread, seen: file().row(thread)!.version }; }) } })).status).toBe(200);
const wishes = () => one.store.db.prepare('SELECT count(*) FROM wishes').pluck().get() as number;
/** The provider was told everything, and has been looked at since. */
const settled = async () => { await until(() => wishes() === 0, 'the provider was not told'); const { health } = one.store.mailbox(id)!; one.deps.inside.emit('check', id); await until(() => { const now = one.store.mailbox(id)!.health; return now.state === 'live' && health.state === 'live' && now.checkedAt > health.checkedAt; }, 'nobody looked'); };
const places = (refs: string[]) => refs.map((ref) => [file().byRef(ref)!.place, box.mails().find((mail) => mail.ref === ref)!.place]);

test.each([['one', 1], ['some, each by itself', 4], ['many in one call', 14]] as const)('%s: archived, Google does it, and the answer is lost until the history has said so', async (_, count) => {
  const own = Array.from({ length: count }, (_, i) => both(`Note ${i}`)), theirs = count > 1 ? [box.deliver({ subject: 'From somebody' })] : [], all = [...own, ...theirs];
  await live();
  expect(places(all)).toEqual(all.map(() => ['inbox', 'inbox']));
  // So often it is asked for at once. After that the round goes on, and the wish waits.
  google.behaviour.cut = Array.from({ length: 3 }, () => ({ how: 'after' as const, on: /modify$|batch$/i }));
  await archive(all);
  await settled();
  expect(google.behaviour.cut).toEqual([]);
  expect(places(all)).toEqual([...own.map(() => ['sent', 'sent']), ...theirs.map(() => ['archive', 'archive'])]);
});

test('an undo brings it back into the inbox, before Google has heard of it and after', async () => {
  const own = both('Note'), later = both('Another');
  await live();
  const press = async (ref: string) => { const id = crypto.randomUUID(), { thread } = file().byRef(ref)!; expect((await maya.ask('act', { in: { id, do: 'move', to: 'archive', threads: [{ id: thread, seen: file().row(thread)!.version }] } })).status).toBe(200); return id; };
  const undo = async (id: string) => expect((await maya.ask('undo', { params: { id } })).body.threads.map((it: { ok: boolean }) => it.ok)).toEqual([true]);
  await undo(await press(own));
  const heard = await press(later);
  await settled();
  expect(places([own, later])).toEqual([['inbox', 'inbox'], ['sent', 'sent']]);
  await undo(heard);
  await settled();
  expect(places([own, later])).toEqual([['inbox', 'inbox'], ['inbox', 'inbox']]);
});
