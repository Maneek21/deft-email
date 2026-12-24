/**
 * `npm run dev`: a small Deft, the server and the page, with made-up people and mail. Nothing here talks to a real mailbox or to the internet.
 * Everything is new at each start. Press Enter to let a new mail arrive.
 */
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'vite';
import * as sync from '../server/sync/index.ts';
import { startFakeDeft } from './fake-deft/index.ts';
import { rig } from './help/server.ts';
import { newMail } from './help/store.ts';
import { madeUpMail, oneMore, sharedMail } from './made-up-mail.ts';
import type { FakeMail } from '../server/providers/fake/index.ts';

const PAGE = 5190, SERVER = 8790, DEFT = 8791, url = `http://localhost:${PAGE}`;
const path = join(import.meta.dirname, '..', '.dev');
rmSync(path, { recursive: true, force: true });
mkdirSync(join(path, 'backups'), { recursive: true });

const deft = await startFakeDeft({ port: DEFT, emailUrl: url });
const one = await rig({ path, deft, config: { url, port: SERVER, backups: join(path, 'backups') }, log: (line) => console.log(line) });
// Mailboxes belong to people the server knows, so each of them signs in once.
for (const person of ['u_maya', 'u_jonas', 'u_hanne']) await one.signIn(person);
const labels = [{ ref: 'suppliers', name: 'Suppliers', color: '#8a6d3b' }, { ref: 'money', name: 'Money', color: '#3b7a57' }];
const maya = one.connect('u_maya', 'maya@studio.example', { labels }), hello = one.connect('u_jonas', 'hello@studio.example', { name: 'Studio', style: 'folders' });
one.share(hello.id, 'u_maya', 'reply');
one.store.changeMailbox(maya.id, { can: { labels: true, searchAll: true } });

const deliver = ({ box, id }: typeof maya, mail: FakeMail, filling: boolean) => {
  const ref = box.deliver(mail);
  if (!('notBuilt' in sync)) return;
  // Until the sync is built, the mail is put into the store from here.
  const file = one.store.mail(id), { read, remote } = newMail(mail), there = box.mails().find((other) => other.ref === ref)!;
  const changed = file.put([{ read, remote: { ...remote, ...there, headers: null, size: there.raw.length, threadRef: box.options.style === 'labels' ? there.threadRef : null } }], { filling });
  if (!filling) one.deps.events.say({ is: 'threads', rows: changed.threads.map((thread) => file.row(thread)!), gone: changed.gone, arrived: changed.arrived }, { mailbox: id });
};
if ('notBuilt' in sync) one.store.mail(maya.id).setLabels(labels, 'label');
for (const mail of madeUpMail()) deliver(maya, mail, true);
for (const mail of sharedMail()) deliver(hello, mail, true);
for (const { id } of [maya, hello]) if ('notBuilt' in sync) one.store.changeMailbox(id, { health: { state: 'live', checkedAt: Date.now() } }); else one.deps.inside.emit('mailbox', id);

// Vite ends the whole process when nobody is at the keyboard (a test, a job in the background). This is how it is told not to.
process.env.CI = 'true';
const page = await createServer({ configFile: join(import.meta.dirname, '..', 'vite.config.ts') });
await page.listen();
console.log(`\n  Email:        ${url}\n  Made-up Deft: ${deft.url}   (press "Allow as Maya" there)\n  Server:       http://127.0.0.1:${SERVER}\n\n  Press Enter to let a new mail arrive. Ctrl+C ends it.\n`);
let count = 0;
process.stdin.on('data', () => deliver(maya, oneMore(++count), false));
const stop = () => { void Promise.allSettled([page.close(), one.stop(), deft.stop()]).then(() => process.exit(0)); };
process.once('SIGINT', stop).once('SIGTERM', stop);
