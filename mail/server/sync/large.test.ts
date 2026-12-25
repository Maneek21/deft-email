/**
 * What is large in one place: a thread of thousands of mails, how it comes in, is opened and is archived, and a word that stands in every mail. How long it takes, and the longest time nobody else had a turn.
 * `MAILS=100000 npx vitest run --no-file-parallelism server/sync/large.test.ts` is the whole measurement, as the job `speed` prints it. Without it a smaller one watches that the time grows with what comes in, and not with what is there.
 */
import { describe, expect, test } from 'vitest';
import { rig, until, type Rig } from '../../test/help/server.ts';
import { newMail } from '../../test/help/store.ts';
import type { FakeOptions } from '../providers/fake/index.ts';
import { nextSize } from './changes.ts';
import { fileOf } from './file.ts';

const WHOLE = process.env.MAILS !== undefined, MAILS = Number(process.env.MAILS ?? 4000), TALK = WHOLE ? 2000 : 400;
/**
 * How long something takes, and the longest time in it in which nobody else had a turn (`held`). `worked` is the longest of these times without what was waited for:
 * the workspace file is safe on the disk before anything goes on, and how long a disk takes for that is a matter of the machine. It holds the program to its own work.
 */
async function measure(work: () => Promise<unknown>): Promise<{ took: number; held: number; worked: number }> {
  let last = performance.now(), used = process.cpuUsage(), held = 0, worked = 0;
  const look = () => {
    const now = performance.now(), { user, system } = process.cpuUsage(used), gap = Math.max(0, now - last - 5);
    held = Math.max(held, gap); worked = Math.max(worked, Math.min(gap, (user + system) / 1000));
    last = performance.now(); used = process.cpuUsage();
  };
  const turns = setInterval(look, 5), began = performance.now();
  await work();
  const took = performance.now() - began;
  // What stands at the end counts too.
  await new Promise((done) => setTimeout(done, 20));
  clearInterval(turns);
  return { took, held, worked };
}
const say = (what: string, { took, held, worked }: { took: number; held: number; worked: number }) => console.log(`${what}: ${took.toFixed(0)} ms, ${held.toFixed(0)} ms at the most without a turn for others, ${worked.toFixed(0)} ms of work in one go`);

const HOUR = 3_600_000, people = ['ines', 'bob', 'bea', 'zoe'].map((name) => ({ name, email: `${name}@northwind.example` })), maya = { name: 'Maya', email: 'maya@studio.example' };
/** One talk: each mail answers the one before, and names the first one and the last few, as mail programs do. `apart`: as many mails that have nothing to do with each other. */
const talk = (box: ReturnType<Rig['connect']>['box'], from: number, to: number, apart: boolean) => {
  for (let i = from; i < to; i++) {
    const sent = i % 5 === 4;
    box.deliver({ messageId: `m${i}@x.example`, answers: i && !apart ? [...new Set([0, i - 3, i - 2, i - 1])].filter((n) => n >= 0).map((n) => `m${n}@x.example`) : [], subject: apart ? `Letter ${i}` : i ? 'Re: The long talk' : 'The long talk', from: sent ? maya : people[i % 4]!, to: sent ? people : [maya],
      text: `Number ${i}, and some words about paper, price and colour.${i % 7 ? '' : ' Can you look at it?'}`, place: sent ? 'sent' : 'inbox', unread: i % 3 === 0, at: Date.now() - HOUR * 24 * 300 + i * 60_000 });
  }
};

describe.each(['folders', 'labels'] as const)('one thread, with a provider that has %s', (style: FakeOptions['style']) => {
  test(`${TALK} mails of it come in, and then four times as many`, { timeout: 600_000 }, async () => {
    const one = await rig({ checkAnswers: false });
    try {
      const page = await one.signIn('u_maya');
      const comes = async (count: number, round: number, apart = false) => {
        const { box, id } = one.connect('u_maya', `maya${count}${apart}${round}@studio.example`, { style }), file = () => one.store.mail(id), all = (n: number) => until(() => file().refs().length >= n, 'they did not come in', 280_000), what = apart ? 'mails of as many threads' : 'mails of one thread';
        talk(box, 0, count / 2, apart);
        const filled = await measure(async () => { one.deps.inside.emit('mailbox', id); await all(count / 2); });
        await until(() => one.store.mailbox(id)!.health.state === 'live');
        talk(box, count / 2, count, apart);
        const came = await measure(async () => { one.deps.inside.emit('check', id); await all(count); });
        if (!apart) { await until(() => file().list({ list: 'all', limit: 5 })[0]?.count === count); expect(file().list({ list: 'all', limit: 5 })).toMatchObject([{ count, unread: true }]); }
        const both = { took: filled.took + came.took, held: Math.max(filled.held, came.held), worked: Math.max(filled.worked, came.worked) };
        say(`${style}: ${count} ${what}, half of them old and half of them new`, both);
        let read: any;
        const opened = await measure(async () => { read = await page.ask('thread', { params: { id: file().list({ list: 'all', limit: 1 })[0]!.id } }); });
        expect(read.body.messages.length).toBe(apart ? 1 : count);
        if (!apart) say(`${style}: that thread is opened`, opened);
        const archived = await measure(async () => { const { id: thread, version } = file().list({ list: 'all', limit: 1 })[0]!; expect((await page.ask('act', { in: { id: crypto.randomUUID(), threads: [{ id: thread, seen: version }], do: 'move', to: 'archive' } })).status).toBe(200); });
        if (!apart) say(`${style}: that thread of ${count} mails is archived`, archived);
        return { ...both, opened, archived };
      };
      const few = await comes(TALK, 0), many = await comes(TALK * 4, 0);
      // Four times as many take about four times as long. With the square of them it would be sixteen times, in every round. A machine with much else to do is slow now and then: so both are measured by turns until the best of each say it, five times at the most.
      // Archiving is one piece of work, so how long the disk takes at its end says nothing about it.
      const steps = ['in', 'opened', 'archived'] as const, time = (one_: typeof few) => ({ in: one_.took, opened: one_.opened.took, archived: one_.archived.worked }), [small, large] = [time(few), time(many)], times = (step: (typeof steps)[number]) => large[step] / small[step];
      for (let round = 1; round < 5 && steps.some((step) => times(step) >= 9); round++) for (const [best, count] of [[small, TALK], [large, TALK * 4]] as const) { const again = time(await comes(count, round)); for (const step of steps) best[step] = Math.min(best[step], again[step]); }
      for (const step of steps) expect(times(step), step).toBeLessThan(9);
      const apart = await comes(TALK, 0, true), took = { one: small.in, apart: apart.took };
      // What each mail costs is to read, pack and index it, and to write it to the disk. That it belongs to a long thread costs next to nothing. Measured by turns as above.
      for (let round = 1; WHOLE && round < 5 && took.one >= took.apart * 2; round++) { took.one = Math.min(took.one, (await comes(TALK, 10 + round)).took); took.apart = Math.min(took.apart, (await comes(TALK, round, true)).took); }
      if (WHOLE) { expect(took.one / took.apart).toBeLessThan(2); expect(Math.max(few.worked, many.worked, few.opened.worked)).toBeLessThan(100); expect(few.opened.took).toBeLessThan(1000); }
    } finally { await one.stop(); }
  });
});

test('mail comes in several at a time, also while much of what people did waits to be told', { timeout: 120_000 }, async () => {
  const one = await rig({ checkAnswers: false });
  try {
    await one.signIn('u_maya');
    const { box, id } = one.connect('u_maya', 'maya@studio.example', { style: 'folders' }), file = () => one.store.mail(id), come = (from: number, to: number) => talk(box, from, to, true);
    come(0, 2500);
    await one.live(id, 60_000);
    // Each piece lays all of these over what the provider said, which takes as long for one mail as for ten.
    const wish = one.store.db.prepare("INSERT INTO wishes (mailbox, message, change, at, next_at) VALUES (?, ?, '{\"starred\":true}', 1, 9e15)");
    one.store.db.transaction(() => { for (const ref of file().refs()) wish.run(id, file().byRef(ref)!.id); })();
    const steps = one.store.db.prepare('SELECT count(*) FROM events').pluck(), before = steps.get() as number;
    come(2500, 2900);
    const it = await measure(async () => { one.deps.inside.emit('check', id); await until(() => file().refs().length >= 2900, 'they did not come in', 60_000); }), pieces = (steps.get() as number) - before;
    say(`400 mails while 2500 presses wait, in ${pieces} pieces`, it);
    // On a machine with much else to do each piece takes so long that they get small again.
    if (WHOLE) expect(pieces).toBeLessThan(200);
  } finally { await one.stop(); }
});

test.each([[20, 5, 26], [1, 5, 2], [40, 5, 40], [20, 40, 10], [20, 400, 10], [2, 200, 1], [1, 500, 1]])('a piece of %i mails that took %i ms is followed by one of %i', (size, ms, next) => { expect(nextSize(size, ms)).toBe(next); });
test('a piece is never one mail alone for long because every piece takes its time, and never many slow ones', () => {
  const after = (time: (size: number) => number) => { let size = 20; const all = Array.from({ length: 60 }, () => (size = nextSize(size, time(size)))); return all.slice(-20); };
  // 30 ms for the disk, whatever is in it, and one more for each mail.
  expect(Math.min(...after((size) => 30 + size))).toBeGreaterThanOrEqual(5);
  // 80 ms for each mail.
  expect(Math.max(...after((size) => 80 * size))).toBe(1);
});

test(`a word that stands in all of ${MAILS} mails is found at once, and others have their turn`, { timeout: 600_000 }, async () => {
  const one = await rig({ checkAnswers: false });
  try {
    const page = await one.signIn('u_maya'), SMALL = MAILS / 20;
    // One large mailbox, and five smaller ones that are searched with it.
    for (const [n, count] of [MAILS, SMALL, SMALL, SMALL, SMALL, SMALL].entries()) {
      const file = fileOf(one.deps, one.store.addMailbox({ person: one.person('u_maya'), kind: 'fake', name: `Box ${n}`, email: `maya${n}@big.example`, signIn: { box: 'none' } }));
      for (let i = 0; i < count; i += 200) {
        file.put(Array.from({ length: Math.min(200, count - i) }, (_, k) => newMail({ ref: `r${i + k}`, from: people[k % 4]!, subject: `Letter ${i + k}`, text: `Paper and price ${n ? 'small' : `number${i + k}`} ${'colour weight delivery studio '.repeat(8)}`, at: Date.now() - (count - i - k) * 60_000 })), { filling: true });
        await new Promise((done) => setImmediate(done));
      }
    }
    let next: string | null = null;
    for (const [what, q, hits] of [['the first page', 'paper', 50], ['the next page', 'paper', 50], ['a rare word beside it', `paper number${MAILS - 7}`, 1], ['all mails without it, and there are none', 'price -paper', 0]] as const) {
      let found: any;
      const asked = what === 'the next page' ? { q, cursor: next } : { q }, look = async () => { const it = await measure(async () => { found = await page.ask('search', { in: asked }); }); expect([found.status, found.body.hits.length], what).toEqual([200, hits]); say(`a word in all of ${MAILS} mails, ${what}`, it); return it; };
      const most = WHOLE ? 50 : 150, slow = (one_: { worked: number; took: number }) => one_.worked >= most || (hits > 0 && one_.took >= 1000);
      let it = await look();
      for (let round = 1; round < 5 && slow(it); round++) { const again = await look(); it = { ...it, worked: Math.min(it.worked, again.worked), took: Math.min(it.took, again.took) }; }
      next = found.body.cursor;
      expect(it.worked, what).toBeLessThan(most);
      if (hits) expect(it.took, what).toBeLessThan(1000);
    }
  } finally { await one.stop(); }
});
