/** The real server as a process of its own, for the crash test. Its mailbox is in the process of the test (world.ts), and its clock runs faster. */
import { deserialize, serialize } from 'node:v8';
import type { Config } from '../../config.ts';
import { start } from '../../main.ts';
import { fakeMailboxes, type FakeMailbox } from '../../providers/fake/index.ts';
import { send } from '../../providers/imap/send.ts';
import type { MailProvider } from '../../providers/provider.ts';
import type { Asked, Told } from './world.ts';

export type Birth = { config: Config; smtp: number; mailbox: number; ca: string; filesSent: boolean; zero: number; speed: number };
export type Say = { ready: string } | { cannot: string } | { did: 'backup' } | { log: string };
export type Do = 'backup' | 'stop';

const birth = JSON.parse(process.env.CRASH_BIRTH!) as Birth, tell = (what: Say) => { process.send!(what); };
const now = () => Math.round(birth.zero + (Date.now() - birth.zero) * birth.speed);

const ask = async (name: string, ...args: unknown[]): Promise<never> => {
  const answer = await fetch(`http://127.0.0.1:${birth.mailbox}/`, { method: 'POST', body: serialize({ name, args } satisfies Asked) }), told = deserialize(Buffer.from(await answer.arrayBuffer())) as Told;
  if ('gone' in told) throw Object.assign(new Error('gone'), { code: told.gone });
  return told.value as never;
};
const smtp = { server: { host: 'mail.example', port: birth.smtp, tls: 'tls' as const }, user: 'maya', password: 'x', net: { allowPrivate: ['mail.example'], ca: birth.ca, lookup: async () => [{ address: '127.0.0.1', family: 4 }] }, waits: { before: 5000, answer: 5000 } };
const provider: MailProvider = {
  kind: 'fake', can: { labels: false, searchAll: false }, filesSent: birth.filesSent,
  check: () => ask('check'), page: () => ask('page'), changes: (state) => ask('changes', state), get: (refs) => ask('get', refs), raw: (ref) => ask('raw', ref), apply: (refs) => ask('apply', refs),
  async *all() { yield await ask('all'); },
  // The real way out, with every byte of it.
  send: (mail, signal) => send(mail, smtp, signal),
  ...(birth.filesSent ? {} : { fileCopy: ({ operation, copy }) => ask('fileCopy', { operation, copy }) }),
  findSent: (what) => ask('findSent', what), saveDraft: (before, mime) => ask('saveDraft', before, mime), dropDraft: (ref) => ask('dropDraft', ref), readDraft: (ref) => ask('readDraft', ref), close: async () => {},
};
fakeMailboxes.set('maya@studio.example', { open: () => provider } as FakeMailbox);

try {
  const running = await start(birth.config, { now, fake: true, page: null, log: (log) => tell({ log }) });
  // Its own timers count in seconds of the wall. Here a minute is over sooner.
  setInterval(() => running.deps.inside.emit('outgoing', ''), 15);
  // Without the test there is nobody to end this process.
  process.on('disconnect', () => process.exit(1));
  process.on('message', (what: Do) => {
    if (what === 'backup') void running.deps.backup.run().then(() => tell({ did: 'backup' }));
    if (what === 'stop') void running.stop().then(() => process.exit(0));
  });
  tell({ ready: running.url });
} catch (error) { tell({ cannot: String((error as Error).message) }); process.exitCode = 1; process.disconnect(); }
