/**
 * A large mailbox, and a mail server that takes 50 ms longer for every answer. How long a page waits for a list, a thread, an archive and a search, measured over HTTP on this machine,
 * so with a little more than the server's own time. Nobody waits for the mail server, also while new mail comes in and while the mailbox still fills. The mailbox has 200 rules.
 * `MAILS=100000 npx vitest run server/sync/speed.test.ts` is the whole measurement and takes about three minutes. Without it a smaller mailbox watches that nothing gets slow.
 */
import { expect, test } from 'vitest';
import { rig, until } from '../../test/help/server.ts';
import { BigMailbox, share, show } from './test/big.ts';

const MAILS = Number(process.env.MAILS ?? 8_000), /** What is promised, measured alone. Beside all the other tests on a busy machine only something truly slow is a fault. */ LIMIT = process.env.MAILS ? 30 : 150;

test(`lists, threads and archiving out of ${MAILS} mails`, { timeout: 600_000 }, async () => {
  const one = await rig({ checkAnswers: false });
  try {
    const maya = await one.signIn('u_maya'), box = new BigMailbox('maya@big.example', MAILS, { delay: 50 }).hang(), { store } = one;
    const id = store.addMailbox({ person: one.person('u_maya'), kind: 'fake', name: 'Big', email: box.email, signIn: { box: box.email }, can: { labels: true, searchAll: true } });
    // As many rules as a mailbox can have. One in ten of them has something to do with the mail that comes.
    for (let n = 0; n < 200; n++) expect((await maya.ask('newRule', { params: { id }, in: { key: crypto.randomUUID(), when: n % 10 ? { from: { domain: `house${n}.example` }, subject: `word${n}` } : { from: { domain: 'northwind.example' }, subject: 'New' }, then: { place: 'out', star: true } } })).status).toBe(200);
    const took: Record<string, number[]> = {};
    const time = async (name: string, work: () => Promise<{ status: number; body: any }>) => { const at = performance.now(), answer = await work(); (took[name] ??= []).push(performance.now() - at); expect(answer.status, JSON.stringify(answer.body).slice(0, 300)).toBe(200); return answer.body; };
    const lists = ['inbox', 'archive', 'sent', 'all', 'starred'], words = ['contract', 'invoice price', '"paper colour"', 'from:person12', 'is:unread quote', 'has:file', 'subject:studio before:2027', 'zebra', 'thanks -order', 'in:sent proof is:starred'];
    let seen: { id: string; version: number }[] = [], round = 0;
    /** What a person does, one thing after the other: another list or the next page of it, a thread, an archive. */
    const use = async (when: string, rounds: number) => {
      const cursors = new Map<string, string>();
      for (let i = 0; i < rounds; i++, round++) {
        const where = lists[round % lists.length]!, cursor = cursors.get(where), page = await time(`${when}, list`, () => maya.ask('threads', { in: { where, limit: 50, ...(cursor ? { cursor } : {}) } }));
        if (page.cursor) cursors.set(where, page.cursor); else cursors.delete(where);
        seen = [...page.threads, ...seen].slice(0, 200);
        const row = seen[(i * 37) % seen.length]!, back = seen[(i * 53) % seen.length]!;
        await time(`${when}, thread`, () => maya.ask('thread', { params: { id: row.id } }));
        await time(`${when}, archive`, () => maya.ask('act', { in: { id: crypto.randomUUID(), threads: [{ id: back.id, seen: Date.now() }], do: 'move', to: i % 2 ? 'archive' : 'inbox' } }));
        if (i % 4 === 0) await time(`${when}, search`, () => maya.ask('search', { in: { q: words[(i / 4) % words.length]! } }));
        if (i % 4 === 1) await time(`${when}, people`, () => maya.ask('people', { in: { q: `person${i % 90}` } }));
      }
    };

    const began = performance.now();
    one.deps.inside.emit('mailbox', id);
    await until(() => store.mail(id).refs().length >= 50);
    const screen = performance.now() - began;
    await until(() => store.mail(id).refs().length > Math.min(5000, MAILS / 4), 'it did not fill', 60_000);
    await use('while it fills', 60);
    await until(() => { const { health } = store.mailbox(id)!; return health.state === 'live'; }, 'it did not fill', 500_000);
    const filled = performance.now() - began;
    const coming = setInterval(() => box.arrive(`New ${Date.now()}`), 100);
    await use('all here, new mail every 100 ms', 200);
    clearInterval(coming);
    // Whoever presses all the time does not hold up new mail: by now nearly all of it is here.
    expect(box.mails.length - store.mail(id).refs().length).toBeLessThan(10);
    await until(() => store.db.prepare('SELECT count(*) FROM wishes').pluck().get() === 0 && store.mail(id).refs().length === box.mails.length);
    console.log([`${MAILS} mails, every answer of the mail server 50 ms later: the first screen after ${screen.toFixed(0)} ms, all of it after ${(filled / 1000).toFixed(1)} s`, ...Object.entries(took).map(([name, all]) => show(name, all))].join('\n'));
    for (const name of ['list', 'thread', 'archive']) expect(share(took[`all here, new mail every 100 ms, ${name}`]!, 0.95), name).toBeLessThan(LIMIT);
    expect(share(took['all here, new mail every 100 ms, search']!, 0.95)).toBeLessThan(process.env.MAILS ? 200 : 500);
  } finally { await one.stop(); }
});
