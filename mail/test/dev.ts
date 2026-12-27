/**
 * `npm run dev`: a small Deft, the server and the page, with made-up people and mail. Nothing here talks to a real mailbox or to the internet.
 * Everything is new at each start. Press Enter to let a new mail arrive.
 */
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'vite';
import { startFakeDeft } from './fake-deft/index.ts';
import { rig } from './help/server.ts';
import { madeUpMail, oneMore, sharedMail } from './made-up-mail.ts';

const PAGE = 5190, SERVER = 8790, DEFT = 8791, url = `http://localhost:${PAGE}`;
const path = join(import.meta.dirname, '..', '.dev');
rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
mkdirSync(join(path, 'backups'), { recursive: true });

const deft = await startFakeDeft({ port: DEFT, emailUrl: url });
// Its AI is made up too, and always writes the same.
deft.defty.knows = true;
const one = await rig({ path, deft, config: { url, port: SERVER, backups: join(path, 'backups') }, log: (line) => console.log(line) });
// Mailboxes belong to people the server knows, so each of them signs in once.
for (const person of ['u_maya', 'u_jonas', 'u_hanne']) await one.signIn(person);
const labels = [{ ref: 'suppliers', name: 'Suppliers', color: '#8a6d3b' }, { ref: 'money', name: 'Money', color: '#3b7a57' }];
const maya = one.connect('u_maya', 'maya@studio.example', { labels }), hello = one.connect('u_jonas', 'hello@studio.example', { name: 'Studio', style: 'folders' });
one.share(hello.id, 'u_maya', 'reply');
// The names that people see in the menu.
one.store.changeMailbox(maya.id, { name: 'Maya' }); one.store.changeMailbox(hello.id, { name: 'Hello' });
for (const mail of madeUpMail()) maya.box.deliver(mail);
for (const mail of sharedMail()) hello.box.deliver(mail);
for (const { id } of [maya, hello]) await one.live(id);

// Vite ends the whole process when nobody is at the keyboard (a test, a job in the background). This is how it is told not to.
process.env.CI = 'true';
const page = await createServer({ configFile: join(import.meta.dirname, '..', 'vite.config.ts') });
await page.listen();
console.log(`\n  Email:        ${url}\n  Made-up Deft: ${deft.url}   (press "Allow as Maya" there)\n  Server:       http://127.0.0.1:${SERVER}\n\n  Press Enter to let a new mail arrive. Ctrl+C ends it.\n`);
let count = 0;
process.stdin.on('data', () => maya.box.deliver(oneMore(++count)));
const stop = () => { void Promise.allSettled([page.close(), one.stop(), deft.stop()]).then(() => process.exit(0)); };
process.once('SIGINT', stop).once('SIGTERM', stop);
