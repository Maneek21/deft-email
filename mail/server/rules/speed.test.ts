/** How long rules take: while a mailbox fills, and when a pile of new mail has come that all of it is filed. `MAILS=100000 PILE=5000 npx vitest run server/rules/speed.test.ts` is the whole measurement. */
import { expect, test } from 'vitest';
import { rig, until } from '../../test/help/server.ts';
import { BigMailbox } from '../sync/test/big.ts';

const MAILS = Number(process.env.MAILS ?? 4000), PILE = Number(process.env.PILE ?? 600), /** Measured, and not beside all the other tests. */ alone = process.env.MAILS !== undefined;
test(`two hundred rules, ${MAILS} mails to fill and ${PILE} new ones`, { timeout: 600_000 }, async () => {
  const one = await rig({ checkAnswers: false });
  try {
    const maya = await one.signIn('u_maya'), took: Record<string, number> = {};
    for (const rules of [0, 200]) {
      const box = new BigMailbox(`maya${rules}@big.example`, MAILS, { delay: 5 }).hang(), { store } = one, id = store.addMailbox({ person: one.person('u_maya'), kind: 'fake', name: 'Big', email: box.email, signIn: { box: box.email }, can: { labels: true, searchAll: true } });
      for (let n = 0; n < rules; n++) await maya.ask('newRule', { params: { id }, in: { key: crypto.randomUUID(), when: n ? { from: { domain: `house${n}.example` }, subject: `word${n}` } : { subject: 'Pile' }, then: { place: 'out', read: true } } });
      const time = async (name: string, work: () => Promise<unknown>) => { const at = performance.now(); await work(); took[`${name}, ${rules} rules`] = performance.now() - at; };
      await time('fill', async () => { one.deps.inside.emit('mailbox', id); await until(() => store.mailbox(id)!.health.state === 'live', 'it did not fill', 500_000); });
      const still = () => until(() => store.db.prepare('SELECT count(*) FROM wishes').pluck().get() === 0 && store.mail(id).refs().length === box.mails.length, 'it did not come', 300_000);
      await still();
      await time('pile', async () => { for (let n = 0; n < PILE; n++) box.arrive(`Pile ${n}`); await still(); });
      const inbox = store.mail(id).db.prepare("SELECT count(*) FROM messages WHERE place = 'inbox' AND head ->> '$.subject' LIKE 'Pile%'").pluck().get();
      expect(inbox).toBe(rules ? 0 : PILE);
      if (rules) { const tried = performance.now(), { body } = await maya.ask('tryRule', { params: { id }, in: { when: { from: { domain: 'northwind.example' } }, then: { place: 'out' } } }); took['a rule for half of the mail, tried'] = performance.now() - tried; expect(body.count).toBeGreaterThan(0); }
      one.deps.inside.emit('mailbox-gone', id);
    }
    console.log(Object.entries(took).map(([name, ms]) => `${name}: ${ms.toFixed(0)} ms`).join('\n'));
    // Filling runs no rule. A pile that is filed is told to the provider too, so it takes longer than one that is not.
    expect(took['fill, 200 rules']!).toBeLessThan(alone ? took['fill, 0 rules']! * 1.5 + 500 : took['fill, 0 rules']! * 3 + 3000);
    expect(took['pile, 200 rules']! / PILE).toBeLessThan(alone ? 12 : 40);
    expect(took['a rule for half of the mail, tried']!).toBeLessThan(4000);
  } finally { await one.stop(); }
});
