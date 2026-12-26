/**
 * The crash test, short: two servers at once, killed again and again for half a minute, and on a busy machine until enough has happened. test/crash.ts says what happens in it. The long run is `node server/send/test/crash.ts`.
 * It is never the same twice, because the kills fall where they fall. DEFT_SEED changes what the people do.
 */
import { expect, test } from 'vitest';
import { run } from './test/crash.ts';

test('killed at any moment: nobody gets a mail twice, no word is wrong, and without a fault nothing is unsure', { timeout: 400_000 }, async () => {
  const seed = Number(process.env.DEFT_SEED ?? 1), all = await Promise.all([seed, seed + 1].map((one) => run({ operations: 5000, seed: one, seconds: 25, people: 12, pause: 900 })));
  for (const one of all) {
    expect({ doubles: one.doubles, wrong: one.wrong, unsureWithoutFault: one.unsureWithoutFault }, JSON.stringify(one)).toEqual({ doubles: 0, wrong: [], unsureWithoutFault: [] });
    expect(one.mostUnsurePerKill).toBeLessThanOrEqual(1);
    // It was a real test: every mail came to an end, enough was sent, and enough went wrong.
    expect([one.mails === one.operations, one.mails > 30, one.kills > 4, Object.values(one.faults).reduce((sum, times) => sum + times) > 5], JSON.stringify(one)).toEqual([true, true, true, true]);
  }
});
