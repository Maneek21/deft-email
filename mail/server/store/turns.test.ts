import { expect, test } from 'vitest';
import { turns } from './turns.ts';

const busy = (ms: number) => { const until = performance.now() + ms; while (performance.now() < until); };
test('what goes on side by side shares its pauses, so that nobody else waits for all of it', async () => {
  const turn = turns(10), heard: number[] = [], did = [0, 0, 0, 0, 0, 0];
  let last = performance.now();
  const clock = setInterval(() => { heard.push(performance.now() - last); last = performance.now(); }, 1);
  await Promise.all(did.map(async (_, n) => { for (let i = 0; i < 10; i++) { if (turn.over()) await turn.others(); busy(4); did[n]!++; } }));
  clearInterval(clock);
  expect(did).toEqual([10, 10, 10, 10, 10, 10]);
  // 240 ms of work in stretches of about 12 ms. With a pause for each of the six it would be 72 ms at a time. A slow machine may be late now and then.
  expect(heard.length).toBeGreaterThan(8);
  expect(heard.toSorted((a, b) => a - b)[Math.floor(heard.length / 2)]).toBeLessThan(35);
});
test('no pause where nothing takes long', async () => {
  const turn = turns(1000);
  expect(turn.over()).toBe(false);
  let later = false;
  setImmediate(() => { later = true; });
  await turn.others();
  expect(later).toBe(false);
});
