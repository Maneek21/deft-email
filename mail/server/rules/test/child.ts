/** The real server as a process of its own, so that it can be killed while it files mail. The mail servers belong to the test. */
import { start } from '../../main.ts';
import type { Config } from '../../config.ts';
import { lookup } from '../../providers/imap/test/rig.ts';

export type Birth = { config: Config; ahead: number };
const { config, ahead } = JSON.parse(process.env.KILL_BIRTH!) as Birth;
// How the made-up names are found is a function, which does not come along.
await start({ ...config, net: { ...config.net, ...(config.net.allowPrivate ? { lookup } : {}) } }, { now: () => Date.now() + ahead, page: null, log: () => {} });
// Without the test there is nobody to end this process.
process.on('disconnect', () => process.exit(1));
