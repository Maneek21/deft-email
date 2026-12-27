/** Who is given a thread hears of it, and new mail in a thread that somebody has is told to them alone. */
import { describe, expect, test } from 'vitest';
import { until, type Page } from '../../test/help/server.ts';
import { begin as start, on, quiet, got, world, service, one, BEA, OSCAR } from './test/start.ts';

world();

/** Maya shares her mailbox with Jonas. Both are told of all mail on a browser of their own. */
async function begin(style: 'labels' | 'folders' = 'labels') {
  const { maya, box, id } = await start(style), jonas = await one.signIn('u_jonas'), [hers, his] = [service.browser(), service.browser()];
  one.share(id, 'u_jonas', 'reply');
  await one.live(id);
  await on(maya, hers); await on(jonas, his);
  const row = (subject: string) => { const thread = one.store.mail(id).db.prepare("SELECT thread FROM messages WHERE head ->> '$.subject' = ? ORDER BY id DESC").pluck().get(subject) as string | undefined; return thread === undefined ? null : one.store.mail(id).row(thread); };
  return {
    maya, jonas, box, id, hers, his, row,
    /** Mail that lies here for long, so nobody is told of it. */
    async old(...subjects: string[]) { for (const subject of subjects) box.deliver({ from: BEA, subject, messageId: `${subject.replace(/\W/g, '')}@x.example`, at: Date.now() - 48 * 3_600_000 }); await until(() => subjects.every(row)); return subjects.map((subject) => row(subject)!.id); },
    give: async (page: Page, threads: string[], person: string | null) => { const { status, body } = await page.ask('act', { in: { id: crypto.randomUUID(), threads: threads.map((thread) => ({ id: thread, seen: one.store.mail(id).row(thread)!.version })), do: 'own', person } }); if (status !== 200) throw new Error(JSON.stringify(body)); return body; },
  };
}
const said = (browser: { got: { said: object }[] }) => browser.got.map((it) => it.said as { title: string; body: string; threads: string[]; back?: string[]; quiet?: true });

describe('somebody else gives a thread', () => {
  test('to the one who has it now, by name and subject, without a sound. The giver hears nothing, and neither does who takes one', async () => {
    const it = await begin(), [thread] = await it.old('Which paper?');
    await it.give(it.maya, [thread!], 'u_jonas');
    await got(it.his);
    const { name } = one.store.db.prepare("SELECT name FROM people WHERE person = 'u_maya'").get() as { name: string };
    expect(said(it.his)).toMatchObject([{ title: `${name} gave you: Which paper?`, body: BEA.name, threads: [thread], back: [thread], quiet: true }]);
    await it.give(it.maya, [thread!], 'u_maya');
    await quiet();
    expect([it.hers.got.length, it.his.got.length]).toEqual([0, 1]);
  });

  test('ten at once are one notice, and so is one that is given twice in a row', async () => {
    const it = await begin(), all = await it.old(...Array.from({ length: 10 }, (_, i) => `Order ${i}`));
    await it.give(it.maya, all, 'u_jonas');
    await it.give(it.maya, all.slice(0, 2), 'u_jonas');
    await got(it.his); await quiet();
    expect(said(it.his)).toHaveLength(1);
    expect(said(it.his)[0]).toMatchObject({ title: expect.stringMatching(/ gave you 10 threads$/), quiet: true });
    expect(new Set(said(it.his)[0]!.threads)).toEqual(new Set(all));
  });

  test('not when it is taken back before anybody was told, and only that there is something where a device says no more', async () => {
    const it = await begin(), [a, b] = await it.old('One', 'Two'), given = await it.give(it.maya, [a!], 'u_jonas');
    await it.maya.ask('undo', { params: { id: given.id } });
    await quiet();
    expect(it.his.got).toEqual([]);
    const third = service.browser();
    await on(await one.signIn('u_jonas', one.page()), third, { says: 'that', which: 'needs' });
    await it.give(it.maya, [b!], 'u_jonas');
    await got(third);
    expect(said(third)[0]).toMatchObject({ title: 'A colleague gave you something', body: 'Open Email to read it.' });
    expect(JSON.stringify(said(third))).not.toMatch(/Two|Maya/);
  });

  test('the open page of that person is told, and nobody else’s', async () => {
    const it = await begin(), [thread] = await it.old('Which paper?'), after = one.deps.events.newest(), [his, hers] = [await it.jonas.listen(after), await it.maya.listen(after)];
    await it.give(it.maya, [thread!], 'u_jonas');
    one.deps.events.say({ is: 'searched', mailbox: it.id }, { mailbox: it.id });
    const all = async (stream: typeof his) => { const heard: string[] = []; for (;;) { const next = (await stream.next())!; heard.push(next.event.is); if (next.event.is === 'given') expect(next.event).toEqual({ is: 'given', by: 'u_maya', threads: [thread] }); if (next.event.is === 'searched') return heard; } };
    // The row comes first, so the page knows what it is about.
    expect([(await all(his)).filter((is) => is === 'threads' || is === 'given'), (await all(hers)).includes('given')]).toEqual([['threads', 'given'], false]);
    await his.stop(); await hers.stop();
  });

  test('nothing is told to somebody who may not read the mailbox any more by then', async () => {
    const it = await begin(), [thread] = await it.old('Which paper?');
    await it.give(it.maya, [thread!], 'u_jonas');
    one.store.db.prepare('DELETE FROM access').run();
    await quiet();
    expect(it.his.got).toEqual([]);
  });
});

describe.each(['labels', 'folders'] as const)('new mail, in a mailbox with %s', (style) => {
  test('in a thread that somebody has is for them alone, and in one that nobody has for all', async () => {
    const it = await begin(style), [thread] = await it.old('Which paper?');
    await it.give(it.jonas, [thread!], 'u_jonas');
    it.box.deliver({ from: OSCAR, subject: 'Re: Which paper?', messageId: 'r1@x.example', answers: ['Whichpaper@x.example'] });
    await got(it.his); await quiet();
    expect([it.hers.got.length, said(it.his)]).toEqual([0, [expect.objectContaining({ title: 'Oscar Lind', body: 'Re: Which paper?' })]]);
    await it.give(it.jonas, [thread!], null);
    it.box.deliver({ from: OSCAR, subject: 'Re: Which paper?', messageId: 'r2@x.example', answers: ['Whichpaper@x.example', 'r1@x.example'] });
    await got(it.hers); await got(it.his, 2);
    expect(said(it.hers)[0]).toMatchObject({ title: 'Oscar Lind' });
  });
});
