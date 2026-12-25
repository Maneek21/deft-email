/**
 * The server of one version, as the window starts it, in a process of its own. It runs in the folder of that version, on what was built there.
 * The window may be one of an older version, so what the two say to each other may grow but never change.
 */
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { api } from '../../shared/api.ts';
import type { z } from 'zod';
import type * as Config from '../../server/config.ts';
import type * as Main from '../../server/main.ts';
import { mayBegin } from './alone.ts';
import { watch } from './awake.ts';

export type Status = z.input<typeof api.server.out>;
export type Says =
  /** It holds the lock for the data now, and waits for `go`. */
  | { is: 'may-i' }
  | { is: 'ready' }
  /** `newer`: the data was written by a newer version. `key`: the key does not fit, or what lies in its place is none. `held`: something holds a file, and it may work in a moment. `port`: another program was faster. */
  | { is: 'cannot'; kind: 'newer' | 'key' | 'held' | 'port' | 'other'; text: string }
  /** There is at least one mailbox now. */
  | { is: 'mailbox' }
  | { is: 'backup'; status: Status };
export type Hears = 'go' | 'stop' | 'backup';

const say = (what: Says, then = () => {}) => { if (process.connected) process.send!(what, undefined, undefined, then); else then(); };
const built = <T>(...path: string[]) => import(pathToFileURL(join(import.meta.dirname, '..', '..', 'dist', 'server', ...path)).href) as Promise<T>;
const HELD = /^(EPERM|EBUSY|EACCES|SQLITE_(BUSY|CANTOPEN|IOERR)\w*)$/;

await mayBegin();
/** What ends it, once it runs. Until then the wish to end is kept. */
let finish: (() => Promise<void>) | null = null, ending = false;
const end = () => {
  // Whatever hangs, nobody waits longer than this: another start needs the data and the port.
  if (!ending) setTimeout(() => { console.error('It did not end by itself, so it was ended.'); process.exit(1); }, 20_000);
  ending = true;
  const last = finish;
  finish = null;
  last?.().then(() => process.exit(0), (error: unknown) => { console.error(error); process.exit(1); });
};
// However the window goes, the line to it ends.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, end);
process.on('disconnect', end);
if (!process.connected) end();
let backup = () => {};
process.on('message', (what: Hears) => { if (what === 'stop') end(); else if (what === 'backup') backup(); });

try {
  const [{ start }, { readConfig }] = await Promise.all([built<typeof Main>('main.js'), built<typeof Config>('config.js')]);
  if (ending) process.exit(0);
  const { deps, stop } = await start(readConfig(process.env));
  const { store, inside } = deps, mailboxes = store.db.prepare('SELECT id FROM mailboxes').pluck();
  /** As if every mailbox was connected just now: its lines are closed, and a round begins at once. */
  const unwatch = watch(() => {
    deps.log('This computer slept, its clock was set, or its network came or changed. The mailboxes are opened anew.');
    for (const id of mailboxes.all() as string[]) { inside.emit('mailbox', id); inside.emit('outgoing', id); }
  });
  finish = () => { unwatch(); return stop(); };
  if (ending) end();
  else {
    backup = () => void deps.backup.run().then(() => say({ is: 'backup', status: deps.backup.status() }));
    inside.on('mailbox', () => { if (mailboxes.all().length) say({ is: 'mailbox' }); });
    say({ is: 'ready' });
    if (mailboxes.all().length) say({ is: 'mailbox' });
  }
} catch (error) {
  const { message: text, code = '' } = error as Error & { code?: string };
  console.error(error);
  say({ is: 'cannot', text, kind: /written by a newer version/.test(text) ? 'newer' : /master key (does not open|in .* is not a key)/.test(text) ? 'key' : /^Port \d+ is taken/.test(text) ? 'port' : HELD.test(code) ? 'held' : 'other' }, () => process.exit(1));
}
