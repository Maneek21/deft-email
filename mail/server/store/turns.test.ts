import { expect, test } from 'vitest';
import { turns } from './turns.ts';

const busy = (ms: number) => { const until = performance.now() + ms; while (performance.now() < until); };
test('what goes on side by side shares its pauses, so that nobody else waits for all of it, and each of them comes further', async () => {
  const turn = turns(10), did = [0, 0, 0, 0, 0, 0], total = () => did.reduce((sum, one) => sum + one), between: number[] = [], apart: number[] = [];
  let last = 0;
  const others = setInterval(() => { between.push(total() - last); last = total(); apart.push(Math.max(...did) - Math.min(...did)); }, 1);
  await Promise.all(did.map(async (_, n) => { for (let i = 0; i < 10; i++) { if (turn.over()) await turn.others(); busy(4); did[n]!++; } }));
  clearInterval(others);
  expect(did).toEqual([10, 10, 10, 10, 10, 10]);
  // Three of these take longer than the time one may hold the others. With a pause for each of the six it would be eighteen in a row.
  expect(Math.max(...between)).toBeLessThanOrEqual(8);
  expect(Math.max(...apart)).toBeLessThanOrEqual(8);
});
