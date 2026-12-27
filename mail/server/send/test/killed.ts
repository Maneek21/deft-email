/** The real server as a process of its own, on data that belongs to a test. A mail that is due goes out, and in the moment in which that is written down, before anything else follows, the process is killed. */
import { start } from '../../main.ts';
import type { Config } from '../../config.ts';
import { FakeMailbox, fakeMailboxes, type FakeOptions } from '../../providers/fake/index.ts';

export type Birth = { config: Config; ahead: number; box: FakeOptions };
const { config, ahead, box } = JSON.parse(process.env.KILLED_BIRTH!) as Birth;
fakeMailboxes.set(box.email, new FakeMailbox(box));
process.on('disconnect', () => process.exit(1));
// Nothing asks the provider here for mail: that belongs to the test.
const running = await start(config, { now: () => Date.now() + ahead, fake: true, page: null, log: () => {}, parts: { sync: {} } });
const say = running.deps.events.say.bind(running.deps.events);
running.deps.events.say = (event, to) => { if (event.is === 'outgoing' && event.outgoing.state === 'accepted') process.kill(process.pid, 'SIGKILL'); say(event, to); };
running.deps.inside.emit('outgoing', '');
