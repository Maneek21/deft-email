/** A server as a process of its own that ends in the worst moment for "Send and archive": the mail has gone, and nobody has archived anything yet. Then one that is started on the same data. See ../archive.test.ts. */
import { randomUUID } from 'node:crypto';
import { writeSync } from 'node:fs';
import type { ThreadRow } from '../../../shared/types.ts';
import { agree, type FakeDeft } from '../../../test/fake-deft/index.ts';
import { rig, until } from '../../../test/help/server.ts';
import type { FakeOptions } from '../../providers/fake/index.ts';
import { fakeMailboxes, FakeMailbox } from '../../providers/fake/index.ts';

export type Birth = { path: string; /** The address of the made-up Deft, which outlives both servers. */ url: string; style: NonNullable<FakeOptions['style']>; kill: boolean; /** When the mail came that is answered. */ at: number };
const { path, url, style, kill, at } = JSON.parse(process.env.LEAVES_BIRTH!) as Birth, BEA = { name: 'Bea Oduya', email: 'bea@northwind.example' }, email = 'maya@studio.example';
/** On the way before this process can end. */
const say = (line: string) => { writeSync(1, `${line}\n`); };
/** The world outside is made up in each process anew: the same mail lies in the same mailbox. */
const deliver = (box: FakeMailbox) => { box.deliver({ from: BEA, subject: 'Plan', text: 'Can you come on Monday?', messageId: 'plan@x.example', at }); };
const deft = { url, agree } as unknown as FakeDeft;
if (kill) {
  const one = await rig({ path, deft }), maya = await one.signIn('u_maya'), { box, id } = one.connect('u_maya', email, { style, now: one.now });
  deliver(box);
  await one.live(id);
  const [{ id: thread, version }] = (await maya.ask('threads', { in: { where: 'inbox' } })).body.threads as [ThreadRow], { messages } = (await maya.ask('thread', { params: { id: thread } })).body;
  const draft = (await maya.ask('newDraft', { in: { key: randomUUID(), mode: 'reply', mailbox: id, thread, answers: messages[0].id, to: [BEA], subject: 'Re: Plan', html: '<p>Yes.</p>' } })).body;
  const { body } = await maya.ask('send', { params: { id: draft.id }, in: { revision: draft.revision, key: randomUUID(), seen: version, archive: true } });
  say(`${body.state} ${body.archive ? 'archive' : ''}`);
  const { events } = one.deps, tell = events.say.bind(events);
  events.say = (event, to) => { if (event.is === 'outgoing' && event.outgoing.state === 'accepted') { say(`went ${box.went.length}`); process.kill(process.pid, 'SIGKILL'); } tell(event, to); };
  one.clock.ahead += 60_000;
  one.deps.inside.emit('outgoing', id);
} else {
  const box = new FakeMailbox({ email, name: 'Maya Lindqvist', style });
  deliver(box);
  fakeMailboxes.set(email, box);
  const one = await rig({ path, deft }), { archive } = one.store.db.prepare('SELECT archive FROM outgoing').get() as { archive: number | null };
  // It was done here at the start already, before anybody could ask. The provider hears it as soon as Deft has said yes.
  say(archive === null ? 'archived here' : 'not archived');
  const maya = await one.signIn('u_maya');
  await until(() => box.mails('archive').length === 1, 'the provider did not hear it');
  say(`archived there, inbox ${(await maya.ask('threads', { in: { where: 'inbox' } })).body.threads.length}, went ${box.went.length}`);
  await one.stop();
  process.exit(0);
}
