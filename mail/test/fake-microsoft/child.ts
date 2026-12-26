/** The real server as a process of its own, so that it can be killed in the middle of a send. The made-up Microsoft is in the process of the test. */
import type { Config } from '../../server/config.ts';
import { start } from '../../server/main.ts';

export type Birth = { config: Config; ahead: number };
const { config, ahead } = JSON.parse(process.env.KILL_BIRTH!) as Birth;
const { deps } = await start(config, { now: () => Date.now() + ahead, page: null, log: () => {} });
setInterval(() => deps.inside.emit('outgoing', ''), 50);
// Without the test there is nobody to end this process.
process.on('disconnect', () => process.exit(1));
