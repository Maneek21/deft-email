/** For apart.test.ts, in a process of its own: a mail that wants all memory, and the one after it. */
import { readForStoreApart, Threads, threads } from '../apart.ts';

threads.own = new Threads({ file: new URL('./never.ts', import.meta.url), job: 'test', memory: 48 });
const said: string[] = [];
for (const text of ['Subject: Hungry\n\nThis wants all memory', 'Subject: Next\n\nHi']) { const one = await readForStoreApart({ raw: Buffer.from(text), headers: null }); said.push(one.subject, one.text || (one.parts.view as { unread: string }).unread); }
console.log(JSON.stringify(said));
