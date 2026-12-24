/** Fifty mailboxes at once: every one gets its first screen soon, few of them work at the same time, all of them come to their end, and the memory does not grow with their number. */
import { expect, test } from 'vitest';
import { rig, until } from '../../test/help/server.ts';
import { BigMailbox } from './test/big.ts';

const MB = 1024 * 1024, BOXES = Number(process.env.BOXES ?? 50), MAILS = 300, SIZE = 40_000;

/** The most memory of the whole process while `count` mailboxes are filled. The mail is made before, so that only the work of the server counts. */
async function fill(count: number) {
  const one = await rig({ checkAnswers: false });
  try {
    await one.signIn('u_maya');
    // They share their bytes: the mail itself lies in the test once.
    const pattern = new BigMailbox('pattern@many.example', MAILS, { size: SIZE }), boxes = Array.from({ length: count }, (_, i) => { const box = new BigMailbox(`maya${i}@many.example`, 0, { delay: 20 }); box.take(pattern); return box.hang(); });
    const ids = boxes.map((box) => one.store.addMailbox({ person: one.person('u_maya'), kind: 'fake', name: box.email, email: box.email, signIn: { box: box.email }, can: { labels: true, searchAll: true } }));
    globalThis.gc?.();
    const before = process.memoryUsage().rss, began = performance.now();
    let most = before, screens = 0, together = 0;
    const looking = setInterval(() => { most = Math.max(most, process.memoryUsage().rss); together = Math.max(together, boxes.reduce((sum, box) => sum + box.pages, 0)); }, 5);
    for (const id of ids) one.deps.inside.emit('mailbox', id);
    await until(() => ids.every((id) => one.store.mail(id).refs().length >= 50), 'a mailbox waited for its first screen', 60_000);
    screens = performance.now() - began;
    await until(() => ids.every((id) => one.store.mailbox(id)!.health.state === 'live'), 'a mailbox did not fill', 240_000);
    clearInterval(looking);
    for (const id of ids) expect(one.store.mail(id).refs().length).toBe(MAILS);
    return { screens, seconds: (performance.now() - began) / 1000, grew: (most - before) / MB, together };
  } finally { await one.stop(); }
}

test(`${BOXES} mailboxes are filled at once in little memory`, { timeout: 400_000 }, async () => {
  const many = await fill(BOXES);
  console.log(`${BOXES} mailboxes with ${MAILS} mails of ${SIZE / 1000} KB: all first screens after ${(many.screens / 1000).toFixed(1)} s, all mail after ${many.seconds.toFixed(0)} s, ${many.together} pages at the same time at most, ${many.grew.toFixed(0)} MB more memory at most (${((BOXES * MAILS * SIZE) / MB).toFixed(0)} MB of mail went through)`);
  // Two doors with three places each.
  expect(many.together).toBeLessThanOrEqual(6);
  expect(many.grew).toBeLessThan(400);
});
